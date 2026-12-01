import { CARD_MIN_KOPECKS, formatRub, LEGAL_PATHS, type ActivePaymentMethod, type DigitalCheckoutInput, type DigitalPurchaseInput } from '@istock/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Page } from '../../components/layout/Page';
import { Button } from '../../components/ui/Button';
import { ErrorState } from '../../components/ui/StateViews';
import { ApiError, api, errorMessage } from '../../lib/api';
import { queryKeys } from '../../lib/queries';

const CARD_SECTIONS = [
  { prefix: 'playstation_', label: 'PlayStation' },
  { prefix: 'roblox_', label: 'Roblox' },
  { prefix: 'pubg_', label: 'PUBG' },
  { prefix: 'app_store_', label: 'App Store & iTunes' },
];
type Mode = DigitalPurchaseInput['kind'];
const STEAM_MODES = { topup: 'Пополнение Steam', gift: 'Игры Steam' } as const;
type SteamMode = keyof typeof STEAM_MODES;
const FIELD = 'w-full rounded-lg border border-outline-variant bg-surface-container-lowest px-3 py-2.5 text-on-surface';
const LABEL = 'flex flex-col gap-1 text-label-lg';

export function DigitalPage() {
  const [selected, setSection] = useState('');
  const [steamMode, setSteamMode] = useState<SteamMode>('topup');
  const catalog = useQuery({ queryKey: ['digital-catalog'], queryFn: api.digitalCatalog, staleTime: 60_000 });
  const kinds = catalog.data?.kinds ?? [];
  const steam = (Object.keys(STEAM_MODES) as SteamMode[]).filter((kind) => kinds.includes(kind));
  const currentSteam = steam.includes(steamMode) ? steamMode : steam[0];
  const sections: { id: string; label: string; mode: Mode; categories: { id: string; name: string }[] }[] = [];
  if (currentSteam) sections.push({ id: 'steam', label: 'Steam', mode: currentSteam, categories: [] });
  if (kinds.includes('card')) {
    for (const section of CARD_SECTIONS) {
      const categories = catalog.data?.categories.filter(({ id }) => id.startsWith(section.prefix)) ?? [];
      if (categories.length) sections.push({ id: section.prefix, label: section.label, mode: 'card', categories });
    }
  }
  if (kinds.includes('stars')) sections.push({ id: 'stars', label: 'Telegram Stars', mode: 'stars', categories: [] });
  const current = sections.find(({ id }) => id === selected) ?? sections[0];

  return (
    <Page subtitle="Цифровые товары" hasBackButton>
      <h1 className="mb-space-lg text-headline-md">Цифровые товары</h1>
      {catalog.isPending && <p>Загружаем каталог…</p>}
      {catalog.isError && <ErrorState message={errorMessage(catalog.error)} onRetry={() => void catalog.refetch()} />}
      {catalog.data && (catalog.data.enabled && current ? (
        <>
          <nav aria-label="Виды товаров" className="mb-space-lg flex flex-wrap gap-2">
            {sections.map(({ id, label }) => (
              <Button key={id} variant={current.id === id ? 'primary' : 'secondary'} aria-pressed={current.id === id}
                onClick={() => setSection(id)}>{label}</Button>
            ))}
          </nav>
          {current.id === 'steam' && (
            <nav aria-label="Услуги Steam" className="mb-space-md flex flex-wrap gap-2">
              {steam.map((kind) => (
                <Button key={kind} variant={kind === currentSteam ? 'primary' : 'secondary'} aria-pressed={kind === currentSteam}
                  onClick={() => setSteamMode(kind)}>{STEAM_MODES[kind]}</Button>
              ))}
            </nav>
          )}
          <DigitalForm key={`${current.id}:${current.mode}`} mode={current.mode} categories={current.categories} />
        </>
      ) : <p>Цифровые товары сейчас недоступны.</p>)}
    </Page>
  );
}

function DigitalForm({ mode, categories }: { mode: Mode; categories: { id: string; name: string }[] }) {
  const navigate = useNavigate();
  const client = useQueryClient();
  const [category, setCategory] = useState('');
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
    <form className="rounded-xl bg-surface-container p-space-lg"
      onSubmit={(event) => {
        event.preventDefault();
        if (purchase && !busy) {
          create.reset();
          quote.mutate(purchase);
        }
      }}>
      <fieldset disabled={busy} className="flex flex-col gap-space-md">
        {mode === 'card' && (
          <>
            <label className={LABEL}>Бренд и регион
              <select className={FIELD} value={category} onChange={(event) => { setCategory(event.target.value); setCardId(''); }}>
                <option value="">Выберите бренд</option>
                {categories.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
              </select>
            </label>
            {category && (
              <label className={LABEL}>Номинал
                <select className={FIELD} value={cardId} disabled={!cards.data?.length} onChange={(event) => setCardId(event.target.value)}>
                  <option value="">{cards.isPending ? 'Загрузка…' : cards.data?.length ? 'Выберите номинал' : 'Нет в наличии'}</option>
                  {cards.data?.map(({ id, name, priceKopecks }) => <option key={id} value={id}>{name} · {formatRub(priceKopecks)}</option>)}
                </select>
              </label>
            )}
          </>
        )}
        {mode === 'topup' && (
          <>
            <label className={LABEL}>Логин Steam
              <input className={FIELD} type="text" maxLength={64} autoCapitalize="none" autoComplete="off"
                value={steamLogin} onChange={(event) => setSteamLogin(event.target.value)} />
            </label>
            <label className={LABEL}>Сумма зачисления, ₽
              <input className={FIELD} inputMode="decimal" maxLength={8} placeholder="От 100 до 10 000 ₽"
                value={amount} onChange={(event) => setAmount(event.target.value)} />
            </label>
          </>
        )}
        {mode === 'stars' && (
          <>
            <label className={LABEL}>Получатель в Telegram
              <input className={FIELD} value={username} placeholder="@username" maxLength={33} autoCapitalize="none"
                onChange={(event) => setUsername(event.target.value)} />
            </label>
            <label className={LABEL}>Количество Stars к зачислению
              <input className={FIELD} value={quantity} inputMode="numeric" maxLength={6}
                onChange={(event) => setQuantity(event.target.value)} />
            </label>
          </>
        )}
        {mode === 'gift' && (
          <>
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
          </>
        )}
        {failedQuery && <ErrorState message={errorMessage(failedQuery.error)} onRetry={() => void failedQuery.refetch()} />}
        {quote.isError && <p role="alert" className="text-error">{errorMessage(quote.error)}</p>}
        <Button type="submit" variant={currentQuote ? 'secondary' : 'primary'} disabled={!purchase} isLoading={quote.isPending}>
          Проверить цену
        </Button>
        {currentQuote && (
          <section aria-label="Итого" className="flex flex-col gap-space-sm border-t border-outline-variant pt-space-md">
            <h2 className="text-headline-sm">{currentQuote.name}</h2>
            {mode === 'gift' && <p className="break-all text-body-sm">Получатель — {inviteUrl.trim()}</p>}
            {mode === 'stars' && <p className="text-body-sm">Получатель — {username.trim()}</p>}
            <p className="text-body-lg">К оплате {starRate
              ? `${Math.ceil(currentQuote.priceKopecks / starRate)} ⭐`
              : formatRub(currentQuote.priceKopecks)}</p>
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
            <Button isLoading={create.isPending}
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
