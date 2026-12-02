import {
  CARD_MIN_KOPECKS, formatRub, LEGAL_PATHS, STEAM_AMOUNT_PATTERN, STEAM_INVITE_PATTERN, STEAM_LOGIN_PATTERN,
  STEAM_TOPUP_MAX_RUB, STEAM_TOPUP_MIN_RUB,
  type ActivePaymentMethod, type DigitalCardCategoryDto, type DigitalCheckoutInput, type DigitalPurchaseInput,
} from '@istock/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import instructionVideo from '../../../../server/assets/instruction.mp4?url';
import { Page } from '../../components/layout/Page';
import { Button } from '../../components/ui/Button';
import { Icon } from '../../components/ui/Icon';
import { EmptyState, ErrorState, Skeleton } from '../../components/ui/StateViews';
import { ApiError, api, errorMessage } from '../../lib/api';
import { queryKeys } from '../../lib/queries';
import type { IconName } from '../../lib/icons';
import { CardCategoryPicker, cardRegionLabel } from './CardCategoryPicker';
import { storefrontSections } from './storefront';

const STEAM_AMOUNTS = [300, 500, 1000, 2500, 5000];
const STEAM_AMOUNT_HELP = `От ${formatRub(STEAM_TOPUP_MIN_RUB * 100)} до ${formatRub(STEAM_TOPUP_MAX_RUB * 100)} зачисления.`;
const PAYMENT_LABELS: Record<ActivePaymentMethod, string> = { XTR: 'Telegram Stars', SBP: 'СБП', CARD: 'Банковская карта' };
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
const FIELD = `min-h-12 w-full scroll-mt-24 rounded-xl border border-outline bg-surface-container-lowest px-3 py-2.5 text-body-md text-on-surface placeholder:text-outline aria-[invalid=true]:border-error ${FOCUS}`;
const LABEL = 'flex flex-col gap-2 text-label-lg';
const PANEL = 'rounded-2xl bg-surface-container p-space-lg';
const CHOICE = 'flex min-h-11 items-center justify-center rounded-xl px-2 py-2 text-center text-label-lg';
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
  const platforms = isSteam ? steam : current?.mode === 'card' ? cards : [];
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
    <Page subtitle={current?.label ?? 'Цифровые товары'} hasBackButton hasBottomNav={!current}>
      {current && (
        <Button variant="ghost" icon="arrow_back" className={`mb-2 self-start ${FOCUS}`}
          onClick={() => state?.fromCatalog ? navigate(-1) : navigate('/digital', { replace: true })}>
          К каталогу
        </Button>
      )}
      <h1 ref={heading} tabIndex={-1}
        className={current ? 'sr-only' : 'mb-space-md scroll-mt-28 text-headline-lg focus:outline-none'}>
        {current?.label ?? 'Цифровые товары'}
      </h1>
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
        current ? <>
          {platforms.length > 1 && (
            <nav aria-label={isSteam ? 'Услуги Steam' : 'Платформы'} className={`mb-space-lg flex gap-1 rounded-2xl bg-surface-container-lowest p-1.5 ${isSteam ? '' : 'flex-wrap'}`}>
              {platforms.map(({ id, label }) => (
                <Link key={id} to={`?service=${id}`} replace state={state} aria-current={id === current.id ? 'page' : undefined}
                  className={`${CHOICE} ${FOCUS} flex-1 ${id === current.id ? 'bg-primary text-on-primary' : 'text-on-surface-variant hover:bg-surface-container'}`}>
                  {label}
                </Link>
              ))}
            </nav>
          )}
          <div className={`${PANEL} mb-space-lg flex items-center gap-4 bg-gradient-to-br from-surface-container-high to-surface-container`}>
            <ProductIcon {...current} />
            <div className="min-w-0">
              <p className="text-headline-md">{current.label}</p>
              <p className="mt-1 text-body-sm text-on-surface-variant">{current.description}</p>
            </div>
          </div>
          <DigitalForm key={current.id} section={current} />
          {isSteam && (
            <p className="mt-space-md text-body-sm text-on-surface-variant">
              © 2026 Valve Corporation. Steam and the Steam logo are trademarks and/or registered trademarks of Valve
              Corporation in the U.S. and/or other countries.
            </p>
          )}
        </> : (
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
  const summaryHeading = useRef<HTMLHeadingElement>(null);

  const cards = useQuery({
    queryKey: ['digital-cards', category], queryFn: () => api.digitalCards(category), enabled: mode === 'card' && !!category,
  });
  const games = useQuery({ queryKey: ['digital-games'], queryFn: api.digitalGames, enabled: mode === 'gift' });
  const editions = useQuery({
    queryKey: ['digital-editions', appId], queryFn: () => api.digitalEditions(appId), enabled: mode === 'gift' && appId > 0,
  });
  const methods = useQuery({ queryKey: queryKeys.paymentMethods, queryFn: api.paymentMethods });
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
  const purchase: DigitalPurchaseInput | null = mode === 'card'
    ? (cards.data?.some(({ id }) => id === cardId) ? { kind: 'card', categoryId: category, cardId } : null)
    : mode === 'topup'
      ? (!loginIssue && !amountIssue ? { kind: 'topup', steamLogin: login, amount: rubles } : null)
      : mode === 'stars'
        ? (username.trim() && /^\d+$/.test(quantity) && Number(quantity) > 0
          ? { kind: 'stars', username: username.trim(), quantity: Number(quantity) } : null)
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
  const loginError = quoteLoginError ? errorMessage(quote.error) : attemptedQuote ? loginIssue : undefined;
  const amountError = quoteAmountError ? errorMessage(quote.error) : attemptedQuote ? amountIssue : undefined;
  const inviteError = attemptedQuote ? inviteIssue : undefined;
  const cardRegion = cardRegionLabel(categories.find(({ id }) => id === category)?.regionCode);
  const canAskForQuote = mode === 'topup' || (mode === 'gift' ? Boolean(region) : Boolean(purchase));

  useEffect(() => {
    if (!currentQuote) return;
    summaryHeading.current?.focus({ preventScroll: true });
    summaryHeading.current?.scrollIntoView?.({ block: 'start' });
  }, [currentQuote]);

  useEffect(() => {
    if (quoteLoginError) steamLoginField.current?.focus();
    if (quoteAmountError) steamAmountField.current?.focus();
  }, [quoteLoginError, quoteAmountError]);

  function resetQuote() {
    if (quote.data || quote.isError) quote.reset();
  }

  function selectCategory(id: string) {
    resetQuote();
    setCategory(id);
    setCard(undefined);
  }

  return (
    <form noValidate
      onSubmit={(event) => {
        event.preventDefault();
        if (busy || !canAskForQuote) return;
        if (!purchase) {
          setAttemptedQuote(true);
          if (mode === 'topup') (loginIssue ? steamLoginField : steamAmountField).current?.focus();
          if (mode === 'gift') steamInviteField.current?.focus();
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
            {isPubg && categories.length > 1 ? (
              <label className={LABEL}>Версия игры
                <select className={FIELD} value={category} onChange={(event) => selectCategory(event.target.value)}>
                  {categories.map(({ id, name }) => (
                    <option key={id} value={id}>
                      {id === 'pubg_battlegrounds_global' ? 'PUBG: BATTLEGROUNDS (весь мир)' : name}
                    </option>
                  ))}
                </select>
              </label>
            ) : isPubg ? (
              <p className="text-label-lg">{selectedCategory?.name}</p>
            ) : (
              <CardCategoryPicker categories={categories} categoryId={category} regionHelp={regionHelp}
                onSelect={selectCategory} />
            )}
            {category && (
              <fieldset className="min-w-0">
                <legend className="mb-3 text-headline-sm">
                  {category === 'pubg_mobile' ? 'Пакет UC' : isPubg ? 'Номинал кода' : 'Номинал карты'}
                </legend>
                {cards.isPending && <div role="status"><span className="sr-only">Загружаем номиналы</span><Skeleton className="h-20 bg-surface-container-high" /></div>}
                {cards.data?.length === 0 && <p className="text-body-sm text-on-surface-variant">Нет в наличии</p>}
                <div className={`grid grid-cols-2 gap-2 ${isPubg ? '' : 'min-[380px]:grid-cols-3'}`}>
                  {cards.data?.map(({ id, name, priceKopecks }) => (
                    <label key={id} className="relative min-w-0">
                      <input type="radio" name="nominal" className="peer sr-only" value={id}
                        checked={cardId === id} onChange={() => { resetQuote(); setCard({ category, id }); }} />
                      <span className={`flex h-full min-h-24 cursor-pointer flex-col justify-between gap-2 rounded-2xl border border-transparent bg-surface-container p-3 peer-checked:border-primary peer-checked:bg-primary/10 peer-focus-visible:ring-2 peer-focus-visible:ring-primary peer-disabled:cursor-default ${isPubg ? '' : 'text-center'}`}>
                        <span className="break-words text-headline-sm">{name}</span>
                        <span className="break-words text-headline-md font-bold tabular-nums text-on-surface">{formatRub(priceKopecks)}</span>
                      </span>
                    </label>
                  ))}
                </div>
              </fieldset>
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
              <p id="steam-login-help" className="flex gap-2 text-body-sm text-on-surface-variant">
                <Icon name="info" className="text-[17px] text-primary" />
                Укажите имя аккаунта, которое вводите при входе в Steam.
              </p>
              {loginError && <p id="steam-login-error" role="alert" className="text-body-sm text-error">{loginError}</p>}
            </div>
            <div className={`${PANEL} space-y-3`}>
              <label className={LABEL}>Сумма зачисления, ₽
                <input ref={steamAmountField} className={`${FIELD} h-16 text-center tabular-nums [font-size:clamp(1rem,6vw,2rem)]`}
                  inputMode="decimal" maxLength={8} required
                  aria-invalid={Boolean(amountError)} aria-describedby={amountError ? 'steam-amount-help steam-amount-error' : 'steam-amount-help'}
                  value={amount} onChange={(event) => { resetQuote(); setAmount(event.target.value); }} />
              </label>
              <p id="steam-amount-help" className="text-body-sm text-on-surface-variant">{STEAM_AMOUNT_HELP}</p>
              {amountError && <p id="steam-amount-error" role="alert" className="text-body-sm text-error">{amountError}</p>}
              <div role="group" aria-label="Быстрый выбор суммы" className="flex flex-wrap gap-1.5">
                {STEAM_AMOUNTS.map((preset) => (
                  <button key={preset} type="button" aria-pressed={Number(rubles) === preset}
                    className={`min-h-11 flex-1 whitespace-nowrap rounded-full px-2 text-label-md ${FOCUS} ${Number(rubles) === preset ? 'bg-primary text-on-primary' : 'bg-surface-container-lowest text-on-surface'}`}
                    onClick={() => { resetQuote(); setAmount(String(preset)); }}>
                    {preset.toLocaleString('ru-RU')} ₽
                  </button>
                ))}
              </div>
            </div>
          </>
        )}
        {mode === 'stars' && (
          <div className={`${PANEL} grid gap-4`}>
            <label className={LABEL}>Получатель в Telegram
              <input className={FIELD} value={username} placeholder="@username" maxLength={33} autoCapitalize="none"
                onChange={(event) => setUsername(event.target.value)} />
            </label>
            <label className={LABEL}>Количество Stars к зачислению
              <input className={FIELD} value={quantity} inputMode="numeric" maxLength={6}
                onChange={(event) => setQuantity(event.target.value)} />
            </label>
          </div>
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
        {quote.isError && !quoteLoginError && !quoteAmountError && <p role="alert" className="text-error">{errorMessage(quote.error)}</p>}
        {!currentQuote && (mode !== 'card' || category) && (
          <div className={mode === 'card' && purchase
            ? 'sticky bottom-0 z-10 -mx-margin bg-surface px-margin pt-2 pb-[max(0.75rem,var(--tg-safe-area-inset-bottom,env(safe-area-inset-bottom,0px)))] sm:static sm:m-0 sm:p-0'
            : undefined}>
            <Button type="submit" size="lg" icon="shopping_cart" isFullWidth disabled={!canAskForQuote} isLoading={quote.isPending}>
              Проверить цену
            </Button>
          </div>
        )}
        {currentQuote && (
          <section aria-label="Итого" className={`${PANEL} flex flex-col gap-space-md`}>
            <h2 ref={summaryHeading} tabIndex={-1}
              className={`scroll-mt-[calc(4rem+var(--tg-content-safe-area-inset-top,0px))] text-headline-sm ${FOCUS}`}>{currentQuote.name}</h2>
            {mode === 'card' && cardRegion && <p className="text-body-sm">Регион карты — {cardRegion}</p>}
            {mode === 'topup' && (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="min-w-0 break-all text-body-sm">Логин получателя — <strong>{login}</strong></p>
                <Button variant="ghost" className={FOCUS} onClick={() => steamLoginField.current?.focus()}>
                  Изменить логин
                </Button>
              </div>
            )}
            {mode === 'gift' && <p className="break-all text-body-sm">Получатель: {inviteUrl.trim()}</p>}
            {mode === 'stars' && <p className="text-body-sm">Получатель: {username.trim()}</p>}
            <p className="flex flex-wrap items-baseline justify-between gap-x-3 border-y border-outline-variant py-3 text-body-md text-on-surface-variant">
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
                <label className={LABEL}>Способ оплаты
                  <select className={FIELD} value={selectedMethod?.method ?? ''}
                    onChange={(event) => { setMethod(event.target.value as ActivePaymentMethod | ''); setAcceptedTerms(false); }}>
                    {availableMethods.length > 1 && <option value="">Выберите способ</option>}
                    {availableMethods.map(({ method }) => <option key={method} value={method}>{PAYMENT_LABELS[method]}</option>)}
                  </select>
                </label>
                {selectedMethod?.method === 'XTR' && (
                  <div className="flex flex-wrap items-center gap-x-3">
                    <label className="flex min-h-11 flex-1 items-center gap-2 text-body-sm">
                      <input type="checkbox" className="size-6 shrink-0 accent-primary" checked={acceptedTerms}
                        onChange={(event) => setAcceptedTerms(event.target.checked)} />
                      Принимаю условия покупки
                    </label>
                    <Link className={`inline-flex min-h-11 items-center text-body-sm text-primary underline ${FOCUS}`}
                      to={LEGAL_PATHS.terms}>Читать условия</Link>
                  </div>
                )}
                <Button size="lg" icon="credit_card" isLoading={create.isPending}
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
              </>
            )}
          </section>
        )}
      </fieldset>
      <p role="status" className="sr-only">
        {quote.isPending ? 'Проверяем цену.' : payable ? `Цена подтверждена. К оплате ${payable}.` : ''}
      </p>
    </form>
  );
}
