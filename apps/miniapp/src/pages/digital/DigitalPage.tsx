import { CARD_MIN_KOPECKS, formatRub, LEGAL_PATHS, type ActivePaymentMethod, type DigitalCheckoutInput, type DigitalPurchaseInput } from '@istock/shared';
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
import { storefrontSections } from './storefront';

const STEAM_AMOUNTS = [300, 500, 1000, 2500, 5000];
type Section = {
  id: string;
  label: string;
  description: string;
  mode: DigitalPurchaseInput['kind'];
  icon: IconName;
  art?: string;
  categories: { id: string; name: string }[];
};
const FOCUS = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary';
const FIELD = `min-h-12 w-full rounded-xl border border-outline-variant bg-surface-container-lowest px-3 py-2.5 text-body-md text-on-surface placeholder:text-outline ${FOCUS}`;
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
  const navigate = useNavigate();
  const client = useQueryClient();
  const [category, setCategory] = useState(categories[0]?.id ?? '');
  const [cardId, setCardId] = useState('');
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

  const cards = useQuery({
    queryKey: ['digital-cards', category], queryFn: () => api.digitalCards(category), enabled: mode === 'card' && !!category,
  });
  const games = useQuery({ queryKey: ['digital-games'], queryFn: api.digitalGames, enabled: mode === 'gift' });
  const editions = useQuery({
    queryKey: ['digital-editions', appId], queryFn: () => api.digitalEditions(appId), enabled: mode === 'gift' && appId > 0,
  });
  const methods = useQuery({ queryKey: ['digital-payment-methods'], queryFn: api.paymentMethods });
  const chosenEdition = editions.data?.find((edition) => edition.subId === subId);
  const rubles = amount.trim().replace(',', '.');
  const purchase: DigitalPurchaseInput | null = mode === 'card'
    ? (cards.data?.some(({ id }) => id === cardId) ? { kind: 'card', categoryId: category, cardId } : null)
    : mode === 'topup'
      ? (steamLogin.trim() && rubles ? { kind: 'topup', steamLogin: steamLogin.trim(), amount: rubles } : null)
      : mode === 'stars'
        ? (username.trim() && /^\d+$/.test(quantity) && Number(quantity) > 0
          ? { kind: 'stars', username: username.trim(), quantity: Number(quantity) } : null)
        : (chosenEdition?.regions.some((offer) => offer.region === region) && inviteUrl.trim()
        ? { kind: 'gift', appId, subId, region, inviteUrl: inviteUrl.trim() } : null);

  const quote = useMutation({
    mutationFn: async (selected: DigitalPurchaseInput) => ({
      ...await api.digitalQuote(selected), purchase: selected,
    }),
  });
  const create = useMutation({
    mutationFn: (input: DigitalCheckoutInput) => api.digitalOrder(input),
    onError: (error, input) => {
      if (!(error instanceof ApiError) || error.code !== 'PRICE_CHANGED') return;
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
  const availableMethods = methods.data?.filter(({ method }) => method !== 'CARD' || (currentQuote?.priceKopecks ?? 0) >= CARD_MIN_KOPECKS);
  const starsSelected = method === 'XTR' || (!method && availableMethods?.length === 1);
  const starRate = starsSelected ? availableMethods?.find(({ method }) => method === 'XTR')?.kopecksPerStar : undefined;
  const busy = quote.isPending || create.isPending;
  const failedQuery = [cards, games, editions, methods].find((query) => query.isError);

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (purchase && !busy) {
          create.reset();
          quote.mutate(purchase);
        }
      }}>
      <fieldset disabled={busy} className="flex min-w-0 flex-col gap-space-lg">
        {mode === 'card' && (
          <>
            <fieldset>
              <legend className="mb-2 text-label-lg">Регион и тип карты</legend>
              <div className="flex flex-wrap gap-1 rounded-2xl bg-surface-container-lowest p-1.5">
                {categories.map(({ id, name }) => (
                  <label key={id} className="relative min-w-0 flex-1">
                    <input type="radio" name="category" className="peer sr-only" value={id} checked={category === id}
                      onChange={() => { setCategory(id); setCardId(''); }} />
                    <span className={`${CHOICE} h-full cursor-pointer text-on-surface-variant peer-checked:bg-surface-container-high peer-checked:text-primary peer-focus-visible:ring-2 peer-focus-visible:ring-primary`}>
                      {name}
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
            {category && (
              <fieldset className="min-w-0">
                <legend className="mb-3 text-headline-sm">{section.id === 'pubg' ? 'Пакет или номинал' : 'Номинал пополнения'}</legend>
                {cards.isPending && <div role="status"><span className="sr-only">Загружаем номиналы</span><Skeleton className="h-20 bg-surface-container-high" /></div>}
                {cards.data?.length === 0 && <p className="text-body-sm text-on-surface-variant">Нет в наличии</p>}
                <div className={`grid grid-cols-2 gap-2 ${section.id === 'pubg' ? '' : 'min-[380px]:grid-cols-3'}`}>
                  {cards.data?.map(({ id, name, priceKopecks }) => (
                    <label key={id} className="relative min-w-0">
                      <input type="radio" name="nominal" className="peer sr-only" value={id}
                        checked={cardId === id} onChange={() => setCardId(id)} />
                      <span className={`flex h-full cursor-pointer flex-col justify-between gap-2 rounded-2xl border border-transparent bg-surface-container p-3 peer-checked:border-primary peer-checked:bg-primary/10 peer-focus-visible:ring-2 peer-focus-visible:ring-primary peer-disabled:cursor-default ${section.id === 'pubg' ? 'min-h-28' : 'min-h-24 text-center'}`}>
                        {section.id === 'pubg' && <Icon name="sell" className="self-start rounded-lg bg-surface-container-high p-1.5 text-[18px] text-primary" />}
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
                <input className={FIELD} type="text" maxLength={64} autoCapitalize="none" autoComplete="off" spellCheck={false}
                  placeholder="Введите логин Steam"
                  aria-describedby="steam-login-help" value={steamLogin} onChange={(event) => setSteamLogin(event.target.value)} />
              </label>
              <p id="steam-login-help" className="flex gap-2 text-body-sm text-on-surface-variant">
                <Icon name="info" className="text-[17px] text-primary" />
                Укажите имя аккаунта, которое вводите при входе в Steam.
              </p>
            </div>
            <div className={`${PANEL} space-y-3`}>
              <label className={LABEL}>Сумма зачисления, ₽
                <input className={`h-16 w-full rounded-xl bg-surface-container-lowest px-3 text-center text-display tabular-nums placeholder:text-headline-sm placeholder:text-outline ${FOCUS}`}
                  inputMode="decimal" maxLength={8} placeholder="От 100 до 10 000 ₽"
                  value={amount} onChange={(event) => setAmount(event.target.value)} />
              </label>
              <div role="group" aria-label="Быстрый выбор суммы" className="flex flex-wrap gap-1.5">
                {STEAM_AMOUNTS.map((preset) => (
                  <button key={preset} type="button" aria-pressed={Number(rubles) === preset}
                    className={`min-h-11 flex-1 whitespace-nowrap rounded-full px-2 text-label-md ${FOCUS} ${Number(rubles) === preset ? 'bg-primary text-on-primary' : 'bg-surface-container-lowest text-on-surface'}`}
                    onClick={() => setAmount(String(preset))}>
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
                onChange={(event) => { setAppId(Number(event.target.value)); setSubId(0); setRegion(''); }}>
                <option value={0}>{games.isPending ? 'Загрузка…' : 'Выберите игру'}</option>
                {games.data?.map(({ appid, name }) => <option key={appid} value={appid}>{name}</option>)}
              </select>
            </label>
            {appId > 0 && (
              <label className={LABEL}>Издание
                <select className={FIELD} value={subId} disabled={!editions.data?.length}
                  onChange={(event) => { setSubId(Number(event.target.value)); setRegion(''); }}>
                  <option value={0}>{editions.isPending ? 'Загрузка…' : editions.data?.length ? 'Выберите издание' : 'Нет предложений'}</option>
                  {editions.data?.map((edition) => <option key={edition.subId} value={edition.subId}>{edition.name}</option>)}
                </select>
              </label>
            )}
            {chosenEdition && (
              <label className={LABEL}>Регион аккаунта Steam
                <select className={FIELD} value={region} onChange={(event) => setRegion(event.target.value)}>
                  <option value="">Выберите регион</option>
                  {chosenEdition.regions.map(({ region, priceKopecks }) => (
                    <option key={region} value={region}>{region} · {formatRub(priceKopecks)}</option>
                  ))}
                </select>
              </label>
            )}
            <label className={LABEL}>Ссылка-приглашение получателя
              <input className={FIELD} type="url" maxLength={200} autoComplete="off" placeholder="https://s.team/p/…"
                value={inviteUrl} onChange={(event) => setInviteUrl(event.target.value)} />
            </label>
          </div>
        )}
        {failedQuery && <ErrorState message={errorMessage(failedQuery.error)} onRetry={() => void failedQuery.refetch()} />}
        {quote.isError && <p role="alert" className="text-error">{errorMessage(quote.error)}</p>}
        {!currentQuote && <Button type="submit" size="lg" icon="shopping_cart" disabled={!purchase} isLoading={quote.isPending}>
          Проверить цену
        </Button>}
        {currentQuote && (
          <section aria-label="Итого" className={`${PANEL} flex flex-col gap-space-md`}>
            <h2 className="text-headline-sm">{currentQuote.name}</h2>
            {mode === 'gift' && <p className="break-all text-body-sm">Получатель: {inviteUrl.trim()}</p>}
            {mode === 'stars' && <p className="text-body-sm">Получатель: {username.trim()}</p>}
            <p className="flex flex-wrap items-baseline justify-between gap-x-3 border-y border-outline-variant py-3 text-body-md text-on-surface-variant">К оплате <strong className="text-headline-lg tabular-nums text-on-surface">{starRate
              ? `${Math.ceil(currentQuote.priceKopecks / starRate)} ⭐`
              : formatRub(currentQuote.priceKopecks)}</strong></p>
            <label className={LABEL}>Способ оплаты
              <select className={FIELD} value={method} onChange={(event) => setMethod(event.target.value as ActivePaymentMethod | '')}>
                <option value="">Выберите способ</option>
                {availableMethods?.map(({ method }) => <option key={method} value={method}>
                  {method === 'XTR' ? 'Telegram Stars' : method === 'SBP' ? 'СБП' : 'Банковская карта'}
                </option>)}
              </select>
            </label>
            {method === 'XTR' && (
              <label className="flex items-start gap-2 text-body-sm">
                <input type="checkbox" className="accent-primary" checked={acceptedTerms}
                  onChange={(event) => setAcceptedTerms(event.target.checked)} />
                <span>Принимаю <Link className="text-primary underline" to={LEGAL_PATHS.terms}>условия покупки</Link></span>
              </label>
            )}
            {create.isError && <p role="alert" className="text-error">{errorMessage(create.error)}</p>}
            <Button size="lg" icon="credit_card" isLoading={create.isPending}
              disabled={!method || !availableMethods?.some((item) => item.method === method) || (method === 'XTR' && !acceptedTerms)}
              onClick={() => {
                if (method) create.mutate({ purchase: currentQuote.purchase, expectedTotalKopecks: currentQuote.priceKopecks, paymentMethod: method });
              }}>
              Выставить счёт
            </Button>
          </section>
        )}
      </fieldset>
    </form>
  );
}
