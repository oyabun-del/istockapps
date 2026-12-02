import {
  CARD_MIN_KOPECKS, formatRub, LEGAL_PATHS, STEAM_AMOUNT_PATTERN, STEAM_INVITE_PATTERN, STEAM_LOGIN_PATTERN,
  STEAM_TOPUP_MAX_RUB, STEAM_TOPUP_MIN_RUB, TELEGRAM_STARS_MAX_QUANTITY, TELEGRAM_STARS_USERNAME_PATTERN,
  type ActivePaymentMethod, type DigitalCardCategoryDto, type DigitalCheckoutInput, type DigitalPurchaseInput,
} from '@istock/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import instructionVideo from '../../../../server/assets/instruction.mp4?url';
import pubgUcIcon from '../../assets/storefront/pubg-uc.png';
import { Page } from '../../components/layout/Page';
import { Button } from '../../components/ui/Button';
import { Icon } from '../../components/ui/Icon';
import { EmptyState, ErrorState, Skeleton } from '../../components/ui/StateViews';
import { ApiError, api, errorMessage } from '../../lib/api';
import { queryKeys } from '../../lib/queries';
import type { IconName } from '../../lib/icons';
import { CardCategoryPicker, cardRegionLabel } from './CardCategoryPicker';
import { DigitalOfferPicker, DigitalPaymentOptions, FieldHelp, ServiceHeading } from './DigitalCheckoutUi';
import { storefrontSections } from './storefront';

const STEAM_AMOUNTS = [300, 500, 1000, 2500, 5000];
const STAR_AMOUNTS = [50, 100, 250, 500, 1000];
const STEAM_AMOUNT_HELP = `От ${formatRub(STEAM_TOPUP_MIN_RUB * 100)} до ${formatRub(STEAM_TOPUP_MAX_RUB * 100)} зачисления.`;
type Section = {
  id: string;
  label: string;
  description: string;
  mode: DigitalPurchaseInput['kind'];
  icon: IconName;
  art?: string;
  categories: DigitalCardCategoryDto[];
};
const FOCUS = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary';
const FIELD = `min-h-12 w-full rounded-xl border border-outline bg-surface-container-lowest px-3 py-2.5 text-base text-on-surface placeholder:text-outline aria-[invalid=true]:border-error ${FOCUS}`;
const LABEL = 'flex flex-col gap-2 text-label-lg';
const PANEL = 'digital-panel';
const CHOICE = 'digital-choice flex min-h-11 items-center justify-center px-2 py-2 text-center text-label-lg';
const FILTERS = [
  { id: 'all', label: 'Все' },
  { id: 'services', label: 'Пополнение и игры' },
  { id: 'cards', label: 'Подарочные карты' },
] as const;

function ProductIcon({ art, icon }: Pick<Section, 'art' | 'icon'>) {
  return (
    <span className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-surface-container-high text-primary">
      {art ? <img src={art} alt="" className="h-full w-full object-contain p-1.5" /> : <Icon name={icon} />}
    </span>
  );
}

function formatQuantity(quantity: number) {
  return quantity.toLocaleString('ru-RU');
}

function pubgVersionLabel(category: DigitalCardCategoryDto) {
  return category.id === 'pubg_battlegrounds_global' ? 'PUBG: BATTLEGROUNDS (весь мир)' : category.name;
}

function VideoInstruction() {
  const [isOpen, setOpen] = useState(false);

  return (
    <div className="space-y-2">
      <Button variant="secondary" icon="movie" isFullWidth className={FOCUS}
        aria-expanded={isOpen} aria-controls="installation-video" onClick={() => setOpen(!isOpen)}>
        Видеоинструкция по установке
      </Button>
      <div id="installation-video" hidden={!isOpen}>
        {isOpen && (
          <video controls playsInline preload="metadata" src={instructionVideo}
            aria-label="Видеоинструкция по установке приложения"
            className="mx-auto max-h-[65dvh] w-full rounded-xl bg-surface-container-lowest" />
        )}
      </div>
    </div>
  );
}

function CatalogGroup({ title, sections, grid = false }: { title: string; sections: Section[]; grid?: boolean }) {
  if (!sections.length) return null;

  return (
    <section aria-label={title} className="space-y-space-sm">
      <h2 className="flex items-center gap-2 text-headline-sm">
        <Icon name={grid ? 'sell' : 'sports_esports'} className="text-[20px] text-primary" />
        {title}
      </h2>
      <ul className={grid ? 'grid grid-cols-2 gap-2' : 'grid gap-2'}>
        {sections.map((section) => (
          <li key={section.id} className="min-w-0">
            <Link to={`?service=${section.id}`} state={{ fromCatalog: true }} aria-label={section.label}
              className={`flex h-full gap-3 rounded-2xl bg-surface-container p-3 hover:bg-surface-container-high motion-safe:transition-colors ${FOCUS} ${grid ? 'min-h-32 flex-col' : 'items-center'}`}>
              <ProductIcon {...section} />
              <span className="flex min-w-0 flex-1 items-center justify-between gap-1">
                <span className="min-w-0">
                  <span className="block break-words text-label-lg">{section.label}</span>
                  <span className="mt-1 block text-body-sm text-on-surface-variant">{section.description}</span>
                </span>
                <Icon name="chevron_right" className="shrink-0 text-[18px] text-primary" />
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function DigitalPage() {
  const [params] = useSearchParams();
  const { state } = useLocation();
  const navigate = useNavigate();
  const [filter, setFilter] = useState<(typeof FILTERS)[number]['id']>('all');
  const catalog = useQuery({ queryKey: ['digital-catalog'], queryFn: api.digitalCatalog, staleTime: 60_000 });
  const { services, cards } = storefrontSections(catalog.data);
  const sections: Section[] = [...services, ...cards];
  const current = catalog.data?.enabled ? sections.find(({ id }) => id === params.get('service')) : undefined;
  const steam = services.filter(({ mode }) => mode === 'topup' || mode === 'gift');
  const isSteam = current?.mode === 'topup' || current?.mode === 'gift';
  const otherCards = current?.mode === 'card' ? cards.filter(({ id }) => id !== current.id) : [];
  const heading = useRef<HTMLHeadingElement>(null);
  const service = params.get('service');
  const previousService = useRef(service);

  useEffect(() => {
    if (previousService.current === service) return;
    previousService.current = service;
    heading.current?.focus({ preventScroll: true });
    heading.current?.scrollIntoView?.({ block: 'start' });
  }, [service]);

  return (
    <Page subtitle="Цифровые товары" hasBackButton hasBottomNav={!current}>
      {current && (
        <Button variant="ghost" icon="arrow_back" className={`digital-back mb-1 self-start ${FOCUS}`}
          onClick={() => state?.fromCatalog ? navigate(-1) : navigate('/digital', { replace: true })}>
          К каталогу
        </Button>
      )}
      {!current && (
        <h1 ref={heading} tabIndex={-1} className="mb-space-md scroll-mt-28 text-headline-lg focus:outline-none">
          Цифровые товары
        </h1>
      )}
      {catalog.isPending && (
        <div role="status" className="grid gap-2">
          <span className="sr-only">Загружаем каталог</span>
          <Skeleton className="h-[72px]" />
          <Skeleton className="h-[72px]" />
          <div className="mt-4 grid grid-cols-2 gap-2">
            <Skeleton className="h-28" />
            <Skeleton className="h-28" />
          </div>
        </div>
      )}
      {catalog.isError && <ErrorState message={errorMessage(catalog.error)} onRetry={() => void catalog.refetch()} />}
      {catalog.data && (catalog.data.enabled && sections.length > 0 ? (
        current ? <div className="digital-service space-y-space-md" data-service={current.id}>
          <ServiceHeading title={current.id === 'playstation' ? 'PlayStation Store' : current.label}
            description={current.description} art={current.art} icon={current.icon} headingRef={heading} />
          {isSteam && steam.length > 1 && (
            <nav aria-label="Услуги Steam" className="grid grid-cols-2 gap-2">
              {steam.map(({ id, mode }) => (
                <Link key={id} to={`?service=${id}`} replace state={state}
                  aria-current={id === current.id ? 'page' : undefined} className={CHOICE}>
                  {mode === 'topup' ? 'Пополнение' : 'Игра в подарок'}
                </Link>
              ))}
            </nav>
          )}
          <DigitalForm key={current.id} section={current} />
          {otherCards.length > 0 && (
            <nav aria-label="Другие подарочные карты" className="flex flex-wrap gap-x-4">
              {otherCards.map(({ id, label }) => (
                <Link key={id} to={`?service=${id}`} replace state={state}
                  className="inline-flex min-h-11 items-center text-label-lg text-on-surface-variant hover:text-white">
                  {label}
                </Link>
              ))}
            </nav>
          )}
          {isSteam && (
            <p className="mt-space-md text-body-sm text-on-surface-variant">
              © 2026 Valve Corporation. Steam and the Steam logo are trademarks and/or registered trademarks of Valve
              Corporation in the U.S. and/or other countries.
            </p>
          )}
        </div> : (
          <div className="space-y-space-xl">
            {services.length > 0 && cards.length > 0 && (
              <div role="group" aria-label="Фильтр каталога" className="flex flex-wrap gap-2">
                {FILTERS.map(({ id, label }) => (
                  <button key={id} type="button" aria-pressed={filter === id} onClick={() => setFilter(id)}
                    className={`min-h-10 rounded-full px-3 text-label-lg ${FOCUS} ${filter === id ? 'bg-primary text-on-primary' : 'bg-surface-container text-on-surface-variant'}`}>
                    {label}
                  </button>
                ))}
              </div>
            )}
            {filter !== 'cards' || !cards.length ? <CatalogGroup title="Пополнение и игры" sections={services} /> : null}
            {filter !== 'services' || !services.length ? <CatalogGroup title="Подарочные карты" sections={cards} grid /> : null}
            <VideoInstruction />
          </div>
        )
      ) : <EmptyState icon="shopping_cart" title="Каталог недоступен" text="Попробуйте зайти позже." />)}
    </Page>
  );
}

function DigitalForm({ section }: { section: Section }) {
  const { mode, categories } = section;
  const isPubg = section.id === 'pubg';
  const regionHelp = section.id === 'playstation'
    ? 'Выберите регион своего аккаунта PlayStation Store. Номинал указан в валюте этого региона.'
    : section.id === 'roblox' ? 'Выберите регион аккаунта Roblox, на котором будете активировать карту Robux.' : undefined;
  const defaultCategory = regionHelp && categories.some(({ regionCode }) => regionCode) ? '' : categories[0]?.id ?? '';
  const navigate = useNavigate();
  const client = useQueryClient();
  const [chosenCategory, setCategory] = useState(defaultCategory);
  const selectedCategory = categories.find(({ id }) => id === chosenCategory);
  const category = selectedCategory?.id ?? defaultCategory;
  const [chosenCard, setCard] = useState<{ category: string; id: string }>();
  const cardId = chosenCard?.category === category ? chosenCard.id : '';
  const [steamLogin, setSteamLogin] = useState('');
  const [amount, setAmount] = useState('');
  const [appId, setAppId] = useState(0);
  const [subId, setSubId] = useState(0);
  const [region, setRegion] = useState('');
  const [inviteUrl, setInviteUrl] = useState('');
  const [username, setUsername] = useState('');
  const [quantity, setQuantity] = useState('');
  const [method, setMethod] = useState<ActivePaymentMethod | ''>('');
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [attemptedQuote, setAttemptedQuote] = useState(false);
  const steamLoginField = useRef<HTMLInputElement>(null);
  const steamAmountField = useRef<HTMLInputElement>(null);
  const steamInviteField = useRef<HTMLInputElement>(null);
  const usernameField = useRef<HTMLInputElement>(null);
  const quantityField = useRef<HTMLInputElement>(null);
  const summaryHeading = useRef<HTMLHeadingElement>(null);

  const cards = useQuery({
    queryKey: ['digital-cards', category], queryFn: () => api.digitalCards(category), enabled: mode === 'card' && !!category,
  });
  const games = useQuery({ queryKey: ['digital-games'], queryFn: api.digitalGames, enabled: mode === 'gift' });
  const editions = useQuery({
    queryKey: ['digital-editions', appId], queryFn: () => api.digitalEditions(appId), enabled: mode === 'gift' && appId > 0,
  });
  const methods = useQuery({ queryKey: queryKeys.paymentMethods, queryFn: api.paymentMethods });
  const starsLimits = useQuery({
    queryKey: ['digital-stars-limits'], queryFn: api.digitalStarsLimits, enabled: mode === 'stars', staleTime: 60_000, retry: false,
  }).data;
  const starsPresets = starsLimits
    ? STAR_AMOUNTS.filter((preset) => preset >= starsLimits.minQuantity && preset <= starsLimits.maxQuantity)
    : [];
  const chosenEdition = editions.data?.find((edition) => edition.subId === subId);
  const rubles = amount.trim().replace(',', '.');
  const login = steamLogin.trim();
  const invitation = inviteUrl.trim();
  const loginIssue = STEAM_LOGIN_PATTERN.test(login) ? undefined
    : login ? 'Используйте латинские буквы, цифры, точку, дефис или подчёркивание.' : 'Введите логин Steam.';
  const amountIssue = !STEAM_AMOUNT_PATTERN.test(rubles)
    ? 'Введите сумму цифрами, с точностью до двух знаков после запятой.'
    : Number(rubles) < STEAM_TOPUP_MIN_RUB || Number(rubles) > STEAM_TOPUP_MAX_RUB
      ? 'Введите сумму в указанном диапазоне.' : undefined;
  const inviteIssue = STEAM_INVITE_PATTERN.test(invitation) ? undefined : 'Вставьте полную ссылку-приглашение вида https://s.team/p/…/….';
  const recipient = username.trim();
  const usernameIssue = TELEGRAM_STARS_USERNAME_PATTERN.test(recipient) ? undefined
    : 'Введите имя пользователя Telegram: от 5 до 32 латинских букв, цифр или знаков подчёркивания.';
  const starsQuantity = Number(quantity);
  const quantityIssue = /^\d+$/.test(quantity) && starsQuantity > 0 && starsQuantity <= TELEGRAM_STARS_MAX_QUANTITY
    ? undefined : 'Введите допустимое целое количество Stars.';
  const purchase: DigitalPurchaseInput | null = mode === 'card'
    ? (cards.data?.some(({ id }) => id === cardId) ? { kind: 'card', categoryId: category, cardId } : null)
    : mode === 'topup'
      ? (!loginIssue && !amountIssue ? { kind: 'topup', steamLogin: login, amount: rubles } : null)
      : mode === 'stars'
        ? (!usernameIssue && !quantityIssue
          ? { kind: 'stars', username: `@${recipient.replace(/^@/, '').toLowerCase()}`, quantity: starsQuantity } : null)
        : (chosenEdition?.regions.some((offer) => offer.region === region) && !inviteIssue
        ? { kind: 'gift', appId, subId, region, inviteUrl: invitation } : null);

  const quote = useMutation({
    mutationFn: async (selected: DigitalPurchaseInput) => ({
      ...await api.digitalQuote(selected), purchase: selected,
    }),
  });
  const create = useMutation({
    mutationFn: (input: DigitalCheckoutInput) => api.digitalOrder(input),
    onError: (error, input) => {
      if (!(error instanceof ApiError)) return;
      if (error.code === 'PAYMENT_METHOD_UNAVAILABLE') void methods.refetch();
      if (error.code !== 'PRICE_CHANGED' && error.code !== 'ORDER_AMOUNT_TOO_LARGE') return;
      setAcceptedTerms(false);
      quote.mutate(input.purchase);
      void client.invalidateQueries({ queryKey: ['digital-cards'] });
      void client.invalidateQueries({ queryKey: ['digital-editions'] });
    },
    onSuccess: (order) => {
      client.setQueryData(queryKeys.order(order.id), order);
      void client.invalidateQueries({ queryKey: queryKeys.orders });
      navigate(`/orders/${order.id}`);
    },
  });
  const currentQuote = JSON.stringify(quote.data?.purchase) === JSON.stringify(purchase) ? quote.data : undefined;
  const availableMethods = methods.data?.filter(({ method }) => method !== 'CARD' || (currentQuote?.priceKopecks ?? 0) >= CARD_MIN_KOPECKS) ?? [];
  const selectedMethod = availableMethods.length === 1 ? availableMethods[0] : availableMethods.find((item) => item.method === method);
  const starRate = selectedMethod?.method === 'XTR' ? selectedMethod.kopecksPerStar : undefined;
  const payable = currentQuote && (starRate
    ? `${Math.ceil(currentQuote.priceKopecks / starRate)} ⭐` : formatRub(currentQuote.priceKopecks));
  const busy = quote.isPending || create.isPending;
  const failedQuery = [cards, games, editions].find((query) => query.isError);
  const quoteErrorCode = quote.error instanceof ApiError ? quote.error.code : undefined;
  const quoteLoginError = mode === 'topup' && quoteErrorCode === 'VALIDATION_ERROR';
  const quoteAmountError = mode === 'topup' && quoteErrorCode === 'ORDER_AMOUNT_TOO_LARGE';
  const quoteQuantityError = mode === 'stars' && quoteErrorCode === 'VALIDATION_ERROR';
  const loginError = quoteLoginError ? errorMessage(quote.error) : attemptedQuote ? loginIssue : undefined;
  const amountError = quoteAmountError ? errorMessage(quote.error) : attemptedQuote ? amountIssue : undefined;
  const inviteError = attemptedQuote ? inviteIssue : undefined;
  const usernameError = attemptedQuote ? usernameIssue : undefined;
  const quantityError = quoteQuantityError ? errorMessage(quote.error) : attemptedQuote ? quantityIssue : undefined;
  const cardRegion = cardRegionLabel(categories.find(({ id }) => id === category)?.regionCode);
  const canAskForQuote = mode === 'topup' || mode === 'stars' || (mode === 'gift' ? Boolean(region) : Boolean(purchase));
  const canChoosePayment = !methods.isPending && !methods.isError && availableMethods.length > 0;

  useEffect(() => {
    if (!currentQuote) return;
    summaryHeading.current?.focus({ preventScroll: true });
    summaryHeading.current?.scrollIntoView?.({ block: 'start' });
  }, [currentQuote]);

  useEffect(() => {
    if (quoteLoginError) steamLoginField.current?.focus();
    if (quoteAmountError) steamAmountField.current?.focus();
    if (quoteQuantityError) quantityField.current?.focus();
  }, [quoteLoginError, quoteAmountError, quoteQuantityError]);

  function resetQuote() {
    if (quote.data || quote.isError) quote.reset();
    if (create.isError) create.reset();
  }

  function selectCategory(id: string) {
    resetQuote();
    setCategory(id);
    setCard(undefined);
  }

  return (
    <form noValidate className="digital-checkout"
      onSubmit={(event) => {
        event.preventDefault();
        if (busy || !canAskForQuote) return;
        if (!purchase) {
          setAttemptedQuote(true);
          if (mode === 'topup') (loginIssue ? steamLoginField : steamAmountField).current?.focus();
          if (mode === 'gift') steamInviteField.current?.focus();
          if (mode === 'stars') (usernameIssue ? usernameField : quantityField).current?.focus();
          return;
        }
        setAttemptedQuote(false);
        setAcceptedTerms(false);
        create.reset();
        quote.mutate(purchase);
      }}>
      <fieldset disabled={busy} className="flex min-w-0 flex-col gap-space-lg">
        {mode === 'card' && (
          <>
            {isPubg ? (
              categories.length > 1 && (
                <fieldset className={PANEL}>
                  <legend className="sr-only">Версия игры</legend>
                  <div className="grid grid-cols-2 gap-2">
                    {categories.map((version) => (
                      <label key={version.id} className="relative min-w-0">
                        <input type="radio" name="pubg-version" className="peer sr-only" value={version.id}
                          checked={version.id === category} onChange={() => selectCategory(version.id)} />
                        <span className={`${CHOICE} h-full [font-size:clamp(0.75rem,3.8vw,0.875rem)]`}>
                          <span className="min-w-0 [overflow-wrap:anywhere]">{pubgVersionLabel(version)}</span>
                        </span>
                      </label>
                    ))}
                  </div>
                </fieldset>
              )
            ) : (
              <CardCategoryPicker categories={categories} categoryId={category} regionHelp={regionHelp}
                quickSelect={Boolean(regionHelp)} onSelect={selectCategory} />
            )}
            {category && (
              <DigitalOfferPicker offers={cards.data} loading={cards.isPending} selected={cardId}
                title={category === 'pubg_mobile' ? 'Пакет UC' : isPubg ? 'Номинал кода' : 'Номинал карты'}
                art={category === 'pubg_mobile' ? pubgUcIcon : section.id === 'roblox' ? section.art : undefined}
                onSelect={(id) => { resetQuote(); setCard({ category, id }); }} />
            )}
            {category && section.id !== 'app-store' && (
              <div className="digital-panel digital-help-panel">
                <FieldHelp title="Где получить код?">
                  После оплаты и выдачи код появится в заказе. {isPubg
                    ? 'Активируйте его для выбранной версии PUBG.'
                    : 'Активируйте его на аккаунте выбранного региона.'}
                </FieldHelp>
              </div>
            )}
          </>
        )}
        {mode === 'topup' && (
          <>
            <div className={`${PANEL} space-y-3`}>
              <label className={LABEL}>Логин Steam
                <input ref={steamLoginField} className={FIELD} type="text" maxLength={64} required
                  autoCapitalize="none" autoComplete="off" spellCheck={false}
                  placeholder="Введите логин Steam"
                  aria-invalid={Boolean(loginError)} aria-describedby={loginError ? 'steam-login-help steam-login-error' : 'steam-login-help'}
                  value={steamLogin} onChange={(event) => { resetQuote(); setSteamLogin(event.target.value); }} />
              </label>
              <p id="steam-login-help" className="text-body-sm text-on-surface-variant">
                Укажите имя аккаунта, которое вводите при входе в Steam.
              </p>
              {loginError && <p id="steam-login-error" role="alert" className="text-body-sm text-error">{loginError}</p>}
              <FieldHelp title="Где найти логин?">
                Откройте Steam, нажмите на имя аккаунта в правом верхнем углу и выберите «Об аккаунте».
              </FieldHelp>
            </div>
            <div className={`${PANEL} space-y-3`}>
              <label className={LABEL}>Сумма зачисления, ₽
                <input ref={steamAmountField} className={`${FIELD} h-16 text-center font-semibold tabular-nums [font-size:clamp(1.25rem,7vw,2rem)]`}
                  inputMode="decimal" maxLength={8} placeholder="0 ₽" required
                  aria-invalid={Boolean(amountError)} aria-describedby={amountError ? 'steam-amount-help steam-amount-error' : 'steam-amount-help'}
                  value={amount} onChange={(event) => { resetQuote(); setAmount(event.target.value); }} />
              </label>
              <p id="steam-amount-help" className="text-body-sm text-on-surface-variant">{STEAM_AMOUNT_HELP}</p>
              {amountError && <p id="steam-amount-error" role="alert" className="text-body-sm text-error">{amountError}</p>}
              <div role="group" aria-label="Быстрый выбор суммы" className="flex flex-wrap gap-1.5">
                {STEAM_AMOUNTS.map((preset) => (
                  <button key={preset} type="button" aria-pressed={Number(rubles) === preset}
                    className="digital-choice digital-amount-preset min-h-11 whitespace-nowrap px-1 text-label-md"
                    onClick={() => { resetQuote(); setAmount(String(preset)); }}>
                    {preset.toLocaleString('ru-RU')} ₽
                  </button>
                ))}
              </div>
            </div>
          </>
        )}
        {mode === 'stars' && (
          <>
            <div className={`${PANEL} space-y-3`}>
              <label className={LABEL}>Получатель в Telegram
                <input ref={usernameField} className={FIELD} value={username} placeholder="@username" maxLength={33}
                  autoCapitalize="none" autoComplete="off" spellCheck={false} required aria-invalid={Boolean(usernameError)}
                  aria-describedby={usernameError ? 'stars-username-help stars-username-error' : 'stars-username-help'}
                  onChange={(event) => { resetQuote(); setUsername(event.target.value); }} />
              </label>
              <p id="stars-username-help" className="text-body-sm text-on-surface-variant">
                Введите @username из профиля получателя.
              </p>
              {usernameError && <p id="stars-username-error" role="alert" className="text-body-sm text-error">{usernameError}</p>}
              <FieldHelp title="Где найти @username?">
                В Telegram откройте «Настройки» и найдите поле «Имя пользователя». Для другого получателя откройте его профиль.
              </FieldHelp>
            </div>
            <div className={`${PANEL} space-y-3`}>
              <label className={LABEL}>Количество Stars к зачислению
                <input ref={quantityField} className={`${FIELD} h-16 text-center font-semibold tabular-nums [font-size:clamp(1.25rem,7vw,2rem)]`}
                  value={quantity} inputMode="numeric" maxLength={6} placeholder="0 ★" required
                  aria-invalid={Boolean(quantityError)}
                  aria-describedby={[starsLimits && 'stars-quantity-help', quantityError && 'stars-quantity-error'].filter(Boolean).join(' ') || undefined}
                  onChange={(event) => { resetQuote(); setQuantity(event.target.value); }} />
              </label>
              {starsLimits && (
                <p id="stars-quantity-help" className="text-body-sm text-on-surface-variant">
                  {formatQuantity(starsLimits.minQuantity)}–{formatQuantity(starsLimits.maxQuantity)} Stars
                </p>
              )}
              {quantityError && <p id="stars-quantity-error" role="alert" className="text-body-sm text-error">{quantityError}</p>}
              {starsPresets.length > 0 && (
                <div role="group" aria-label="Быстрый выбор Stars" className="flex flex-wrap gap-1.5">
                  {starsPresets.map((preset) => (
                    <button key={preset} type="button" aria-pressed={starsQuantity === preset}
                      className="digital-choice digital-amount-preset min-h-11 whitespace-nowrap px-1 text-label-md"
                      onClick={() => { resetQuote(); setQuantity(String(preset)); }}>
                      {formatQuantity(preset)} ★
                    </button>
                  ))}
                </div>
              )}
            </div>
          </>
        )}
        {mode === 'gift' && (
          <div className={`${PANEL} grid gap-4`}>
            <label className={LABEL}>Игра
              <select className={FIELD} value={appId}
                onChange={(event) => { resetQuote(); setAppId(Number(event.target.value)); setSubId(0); setRegion(''); }}>
                <option value={0}>{games.isPending ? 'Загрузка…' : 'Выберите игру'}</option>
                {games.data?.map(({ appid, name }) => <option key={appid} value={appid}>{name}</option>)}
              </select>
            </label>
            {appId > 0 && (
              <label className={LABEL}>Издание
                <select className={FIELD} value={subId} disabled={!editions.data?.length}
                  onChange={(event) => { resetQuote(); setSubId(Number(event.target.value)); setRegion(''); }}>
                  <option value={0}>{editions.isPending ? 'Загрузка…' : editions.data?.length ? 'Выберите издание' : 'Нет предложений'}</option>
                  {editions.data?.map((edition) => <option key={edition.subId} value={edition.subId}>{edition.name}</option>)}
                </select>
              </label>
            )}
            {chosenEdition && (
              <label className={LABEL}>Регион аккаунта Steam
                <select className={FIELD} value={region} onChange={(event) => { resetQuote(); setRegion(event.target.value); }}>
                  <option value="">Выберите регион</option>
                  {chosenEdition.regions.map(({ region, priceKopecks }) => (
                    <option key={region} value={region}>{region} · {formatRub(priceKopecks)}</option>
                  ))}
                </select>
              </label>
            )}
            <label className={LABEL}>Ссылка-приглашение получателя
              <input ref={steamInviteField} className={FIELD} type="url" maxLength={200} autoComplete="off" required
                aria-invalid={Boolean(inviteError)} aria-describedby={inviteError ? 'steam-invite-help steam-invite-error' : 'steam-invite-help'}
                value={inviteUrl} onChange={(event) => { resetQuote(); setInviteUrl(event.target.value); }} />
            </label>
            <p id="steam-invite-help" className="text-body-sm text-on-surface-variant">
              Попросите получателя прислать ссылку быстрого приглашения. Она начинается с https://s.team/p/.
            </p>
            {inviteError && <p id="steam-invite-error" role="alert" className="text-body-sm text-error">{inviteError}</p>}
          </div>
        )}
        {failedQuery && <ErrorState message={errorMessage(failedQuery.error)} onRetry={() => void failedQuery.refetch()} />}
        {quote.isError && !quoteLoginError && !quoteAmountError && !quoteQuantityError && (
          <p role="alert" className="text-error">{errorMessage(quote.error)}</p>
        )}
        {!currentQuote && (mode !== 'card' || category) && (
          <div className="digital-checkout-action" data-sticky={Boolean(purchase)}>
            <Button type="submit" size="lg" isFullWidth className="digital-checkout-button"
              disabled={!canAskForQuote} isLoading={quote.isPending}>
              Проверить цену
            </Button>
          </div>
        )}
        {currentQuote && (
          <section aria-label="Итого" className={`${PANEL} flex flex-col gap-space-md`}>
            <div>
              <p className="mb-1 text-label-md text-on-surface-variant">Итого</p>
              <h2 ref={summaryHeading} tabIndex={-1} className="digital-scroll-target break-words text-headline-md">
                {currentQuote.name}
              </h2>
            </div>
            {mode === 'card' && cardRegion && <p className="text-body-sm">Регион карты — {cardRegion}</p>}
            {isPubg && selectedCategory && <p className="text-body-sm">Версия игры — {pubgVersionLabel(selectedCategory)}</p>}
            {mode === 'topup' && (
              <div>
                <div className="flex flex-wrap items-center justify-between gap-x-2">
                  <p className="min-w-0 break-all text-body-sm">Логин получателя — <strong>{login}</strong></p>
                  <button type="button" className="min-h-11 text-label-lg text-[#a8c6ff]"
                    onClick={() => steamLoginField.current?.focus()}>
                    Изменить логин
                  </button>
                </div>
                <p className="text-body-sm">К зачислению — <strong>{formatRub(Math.round(Number(rubles) * 100))}</strong></p>
              </div>
            )}
            {mode === 'gift' && <p className="break-all text-body-sm">Получатель: {inviteUrl.trim()}</p>}
            {currentQuote.purchase.kind === 'stars' && (
              <div className="space-y-1">
                <div className="flex flex-wrap items-center justify-between gap-x-2">
                  <p className="min-w-0 break-all text-body-sm">Получатель — <strong>{currentQuote.purchase.username}</strong></p>
                  <button type="button" className="min-h-11 text-label-lg text-[#a8c6ff]"
                    onClick={() => usernameField.current?.focus()}>
                    Изменить получателя
                  </button>
                </div>
                <p className="text-body-sm">К зачислению — <strong>{formatQuantity(currentQuote.purchase.quantity)} Stars</strong></p>
              </div>
            )}
            <p className="digital-price-panel flex flex-wrap items-baseline justify-between gap-x-3 text-body-md text-slate-200">
              К оплате <strong className="text-headline-lg tabular-nums text-on-surface">{payable}</strong>
            </p>
            {create.isError && <p role="alert" className="text-error">{errorMessage(create.error)}</p>}
            {methods.isPending || (methods.isFetching && !availableMethods.length) ? (
              <p role="status" className="text-body-sm text-on-surface-variant">Загружаем способы оплаты…</p>
            ) : methods.isError ? (
              <ErrorState message={errorMessage(methods.error)} onRetry={() => void methods.refetch()} />
            ) : !availableMethods.length ? (
              <div className="flex flex-col items-start gap-2">
                <p role="status" className="text-body-sm text-on-surface-variant">
                  {methods.data?.some(({ method }) => method === 'CARD')
                    ? `Картой можно платить от ${formatRub(CARD_MIN_KOPECKS)}. Измените сумму или выберите другой товар.`
                    : 'Способы оплаты сейчас недоступны. Попробуйте загрузить их снова.'}
                </p>
                <Button variant="secondary" icon="refresh" onClick={() => void methods.refetch()}>
                  Обновить способы оплаты
                </Button>
              </div>
            ) : (
              <>
                <DigitalPaymentOptions methods={availableMethods.map((item) => item.method)} selected={selectedMethod?.method}
                  onSelect={(nextMethod) => { setMethod(nextMethod); setAcceptedTerms(false); }} />
                {selectedMethod?.method === 'XTR' && (
                  <div className="flex flex-wrap items-center gap-x-3">
                    <label className="flex min-h-11 flex-1 items-center gap-2 text-body-sm">
                      <input type="checkbox" className="size-6 shrink-0 accent-primary" checked={acceptedTerms}
                        onChange={(event) => setAcceptedTerms(event.target.checked)} />
                      Принимаю условия покупки
                    </label>
                    <Link className="inline-flex min-h-11 items-center text-body-sm text-[#a8c6ff] underline"
                      to={LEGAL_PATHS.terms}>Читать условия</Link>
                  </div>
                )}
              </>
            )}
          </section>
        )}
        {currentQuote && canChoosePayment && (
          <div className="digital-checkout-action" data-sticky={Boolean(selectedMethod) && (selectedMethod?.method !== 'XTR' || acceptedTerms)}>
            <Button size="lg" isFullWidth className="digital-checkout-button" isLoading={create.isPending}
              disabled={!selectedMethod || (selectedMethod.method === 'XTR' && !acceptedTerms)}
              onClick={() => {
                if (selectedMethod) create.mutate({
                  purchase: currentQuote.purchase,
                  expectedTotalKopecks: currentQuote.priceKopecks,
                  paymentMethod: selectedMethod.method,
                });
              }}>
              Выставить счёт
            </Button>
          </div>
        )}
      </fieldset>
      <p role="status" className="sr-only">
        {quote.isPending ? 'Проверяем цену.' : payable ? `Цена подтверждена. К оплате ${payable}.` : ''}
      </p>
    </form>
  );
}
