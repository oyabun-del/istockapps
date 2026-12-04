import { ADMIN_PRICE_PAGE_SIZE, MARKUP_CATEGORIES, MAX_ORDER_TOTAL_KOPECKS, type AdminPricing, type MarkupCategory,
  type PriceAudit, type PriceEdit, type PricePreview, type PriceRevision, type PriceSample } from '@istock/shared';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import { AdminApiError, api } from './api.js';
import { date, rub } from './order-labels.js';

const categories: Record<MarkupCategory, string> = {
  steam_topup: 'Пополнение Steam', steam_gift: 'Steam Gift', playstation: 'PlayStation', roblox: 'Roblox',
  pubg_mobile: 'PUBG Mobile', pubg_battlegrounds: 'PUBG: Battlegrounds', apple: 'Apple', telegram_stars: 'Telegram Stars (старые правила FazerCards)',
};
const sections = { install: 'Приложения', fazer: 'FazerCards', wata: 'WATA Stars', history: 'История' } as const;
type Section = keyof typeof sections;
type Draft = Record<string, string>;

function amount(raw: string): number | null {
  const value = raw.trim().replace(',', '.');
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(value)) return null;
  return Math.round(Number(value) * 100);
}

function optionalRule(key: string) { return key.startsWith('install.app.') || key.startsWith('fazer.category.'); }

function parseDraft(draft: Draft, config: AdminPricing) {
  const edits: PriceEdit[] = [];
  const invalid = new Set<string>();
  for (const [key, raw] of Object.entries(draft)) {
    const value = amount(raw);
    if (value === null && optionalRule(key) && raw.trim() === '') {
      if (config.rules[key] !== undefined) edits.push({ key, value: null });
      continue;
    }
    const min = key.startsWith('install.') ? 1 : 0;
    const max = key.startsWith('install.') ? 100_000_000 : key === 'wata.markup' ? 5000 : 10_000;
    if (value === null || value < min || value > max) invalid.add(key);
    else if (config.rules[key] !== value) edits.push({ key, value });
  }
  return { edits, invalid };
}

function ruleName(config: AdminPricing, key: string): string {
  if (key === 'install.default') return 'Базовая цена приложений';
  if (key === 'fazer.default') return 'Общая наценка FazerCards';
  if (key === 'wata.markup') return 'Наценка WATA Stars';
  if (key.startsWith('install.app.')) {
    const id = key.slice('install.app.'.length);
    return config.apps.find((app) => app.id === id)?.name ?? id;
  }
  const category = key.slice('fazer.category.'.length) as MarkupCategory;
  return categories[category] ?? key;
}

function displayRule(key: string, value: number | null) {
  if (value === null) return 'Общее правило';
  return key.startsWith('install.') ? rub(value) : `${value / 100}%`;
}

export function PricingPage() {
  const [params, setParams] = useSearchParams();
  const [published, setPublished] = useState<number | null>(null);
  const config = useQuery({ queryKey: ['pricing'], queryFn: () => api<AdminPricing>('/pricing'), refetchOnWindowFocus: false });
  const requested = params.get('tab');
  const current = config.data;
  const section: Section = requested && Object.hasOwn(sections, requested) ? requested as Section
    : current?.enabled.install ? 'install' : current?.enabled.fazer ? 'fazer' : current?.enabled.wata ? 'wata' : 'install';
  return <section className="pricing-page">
    <header className="page-header"><div><h1>Цены</h1>{current && <span className="muted">Версия <span className="numeric">{current.version}</span></span>}</div></header>
    <div className="view-tabs" aria-label="Разделы цен">{Object.entries(sections).map(([key, name]) =>
      <button key={key} type="button" aria-pressed={section === key} onClick={() => setParams({ tab: key })}>{name}</button>)}</div>
    {config.isPending && <p className="empty" role="status">Загружаем настройки цен…</p>}
    {config.isError && <p className="notice" role="alert">{config.error.message} <button type="button" onClick={() => void config.refetch()}>Повторить</button></p>}
    {published === current?.version && <p role="status" className="text-success publication">Цены опубликованы.</p>}
    {current && <PricingEditor key={current.version} config={current} section={section} reload={() => config.refetch()}
      onPublished={setPublished} onEdit={() => setPublished(null)} />}
  </section>;
}

function PricingEditor({ config, section, reload, onPublished, onEdit }: {
  config: AdminPricing; section: Section; reload: () => Promise<unknown>; onPublished: (version: number) => void; onEdit: () => void;
}) {
  const client = useQueryClient();
  const [draft, setDraft] = useState<Draft>({});
  const [app, setApp] = useState(config.apps[0]?.id ?? '');
  const [appSearch, setAppSearch] = useState('');
  const [category, setCategory] = useState<MarkupCategory>('steam_topup');
  const [costUsd, setCostUsd] = useState('');
  const [username, setUsername] = useState('');
  const [count, setCount] = useState('100');
  const { edits, invalid } = parseDraft(draft, config);
  const preview = useMutation({ mutationFn: (sample: PriceSample) => api<PricePreview>('/pricing/preview', { version: config.version, edits, sample }) });
  const publish = useMutation({
    mutationFn: () => api<PriceRevision>('/pricing', { version: config.version, edits }),
    onSuccess: (revision) => {
      client.setQueryData(['pricing'], { ...config, ...revision });
      client.invalidateQueries({ queryKey: ['price-history'] });
      setDraft({});
      preview.reset();
      onPublished(revision.version);
    },
  });
  const field = (key: string) => {
    const saved = config.rules[key];
    return { value: draft[key] ?? (saved === undefined ? '' : String(saved / 100)), invalid: invalid.has(key),
      onChange: (value: string) => {
        setDraft((previous) => ({ ...previous, [key]: value })); preview.reset(); publish.reset(); onEdit();
      } };
  };
  const appOptions = config.apps.filter(({ id, name }) => `${name} ${id}`.toLowerCase().includes(appSearch.toLowerCase()));
  const appKey = 'install.app.' + app;
  const categoryKey = 'fazer.category.' + category;
  const busy = publish.isPending;

  function onPreview(event: FormEvent) {
    event.preventDefault();
    if (section === 'install' && app) preview.mutate({ kind: 'install', appId: app });
    if (section === 'fazer') preview.mutate({ kind: 'fazer', category, costUsd: costUsd.trim().replace(',', '.') });
    if (section === 'wata') preview.mutate({ kind: 'wata', username: username.trim(), count: Number(count) });
  }

  if (section === 'history') return <PriceHistory config={config} />;
  if (!config.enabled[section]) return <p className="empty">{sections[section]} — направление сейчас отключено.</p>;

  return <div className="pricing-layout">
    <section className="pricing-rules" aria-label="Правила цены">
      <h2>{sections[section]}</h2>
      {section === 'install' && <>
        <PriceInput label="Базовая цена, ₽" {...field('install.default')} />
        {config.rates.kopecksPerStar !== null && <p className="muted">Оплата в Stars рассчитывается по курсу {rub(config.rates.kopecksPerStar)} за 1 XTR.</p>}
        <hr />
        <label className="price-field">Поиск приложения <input type="search" value={appSearch} onChange={(e) => setAppSearch(e.target.value)} placeholder="Название или ID" /></label>
        <label className="price-field">Приложение <select value={app} onChange={(e) => { setApp(e.target.value); preview.reset(); }}>
          {!app && <option value="">Выберите приложение</option>}
          {app && !appOptions.some((item) => item.id === app) && <option value={app}>{config.apps.find((item) => item.id === app)?.name ?? app}</option>}
          {appOptions.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
        </select></label>
        {!config.apps.length && <p className="muted">Каталог приложений сейчас недоступен.</p>}
        {app && <>
          <PriceInput label="Индивидуальная цена, ₽" {...field(appKey)} placeholder="Используется базовая цена" />
          <p className="muted">Действует {config.rules[appKey] === undefined ? 'базовая' : 'индивидуальная'} цена · {rub(config.rules[appKey] ?? config.rules['install.default'] ?? 0)}</p>
          <button type="button" className="quiet" disabled={!field(appKey).value} onClick={() => field(appKey).onChange('')}>Использовать базовую цену</button>
        </>}
      </>}
      {section === 'fazer' && <>
        <PriceInput label="Общая наценка, %" {...field('fazer.default')} />
        {config.rates.fazerRubPerUsd !== null && <p className="muted">Курс пересчёта {config.rates.fazerRubPerUsd} ₽ за 1 USD.</p>}
        <hr />
        <label className="price-field">Категория <select value={category} onChange={(e) => { setCategory(e.target.value as MarkupCategory); preview.reset(); }}>
          {MARKUP_CATEGORIES.filter((key) => key !== 'telegram_stars').map((key) => <option key={key} value={key}>{categories[key]}</option>)}
        </select></label>
        <PriceInput label="Наценка категории, %" {...field(categoryKey)} placeholder="Используется общая наценка" />
        <p className="muted">Действует {config.rules[categoryKey] === undefined ? 'общая' : 'категорийная'} наценка · {(config.rules[categoryKey] ?? config.rules['fazer.default'] ?? 0) / 100}%</p>
        <button type="button" className="quiet" disabled={!field(categoryKey).value} onClick={() => field(categoryKey).onChange('')}>Использовать общую наценку</button>
      </>}
      {section === 'wata' && <>
        <PriceInput label="Наценка за Stars, %" {...field('wata.markup')} />
        <p className="muted">Допустимая наценка от 0 до 50%. Цена зависит от котировки WATA для получателя.</p>
      </>}
      {invalid.size > 0 && <p role="alert" className="notice danger">Проверьте выделенные значения. Допускаются два знака после запятой.</p>}
      {edits.length > 0 && <div className="draft">
        <h3>Изменения к публикации</h3>
        <ul className="items">{edits.map(({ key, value }) => <li key={key}><span>{ruleName(config, key)}</span><span className="numeric">{displayRule(key, value)}</span></li>)}</ul>
      </div>}
      <div className="publish-actions">
        <button type="button" className="primary" disabled={!edits.length || invalid.size > 0 || busy}
          onClick={() => publish.mutate()}>{busy ? 'Публикуем…' : 'Опубликовать'}</button>
        {Object.keys(draft).length > 0 && <button type="button" className="quiet" disabled={busy}
          onClick={() => { setDraft({}); preview.reset(); publish.reset(); }}>Сбросить правки</button>}
      </div>
      {publish.error && <p role="alert" className="notice danger">{publish.error.message}{publish.error instanceof AdminApiError && publish.error.status === 409 &&
        <> <button type="button" onClick={() => void reload()}>Обновить правила</button></>}</p>}
    </section>
    <section className="price-preview" aria-label="Предпросмотр цены">
      <h2>Предпросмотр цены</h2>
      <form onSubmit={onPreview}>
        {section === 'install' && <p className="muted">{config.apps.find(({ id }) => id === app)?.name ?? 'Выберите приложение слева.'}</p>}
        {section === 'fazer' && <label className="price-field">Стоимость у поставщика, USD
          <input required inputMode="decimal" value={costUsd} onChange={(e) => { setCostUsd(e.target.value); preview.reset(); }} />
        </label>}
        {section === 'wata' && <>
          <label className="price-field">Получатель Telegram <input required placeholder="@username" value={username}
            onChange={(e) => { setUsername(e.target.value); preview.reset(); }} /></label>
          <label className="price-field">Количество Stars <input type="number" required min={50} max={50_000} value={count}
            onChange={(e) => { setCount(e.target.value); preview.reset(); }} /></label>
        </>}
        <button type="submit" disabled={preview.isPending || busy || invalid.size > 0 || (section === 'install' && !app)}>
          {preview.isPending ? 'Рассчитываем…' : 'Рассчитать'}</button>
      </form>
      {preview.isError && <p className="notice" role="alert">{preview.error.message}</p>}
      {preview.data && <Preview result={preview.data} />}
    </section>
  </div>;
}

function PriceInput({ label, value, invalid, onChange, placeholder }: {
  label: string; value: string; invalid: boolean; onChange: (value: string) => void; placeholder?: string;
}) {
  return <label className="price-field">{label}<input type="text" inputMode="decimal" maxLength={14} value={value}
    aria-invalid={invalid || undefined} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} /></label>;
}

function Preview({ result }: { result: PricePreview }) {
  return <div className="preview-result" role="status">
    <dl className="order-meta"><dt>Исходная цена</dt><dd>{rub(result.base)}</dd>
      <dt>До</dt><dd>{rub(result.before)}</dd><dt>После</dt><dd><strong>{rub(result.after)}</strong></dd></dl>
    <p className="muted">Расчёт на {date(result.at)}</p>
    {result.limited && <p className="notice">Применён предел цены WATA.</p>}
    {result.after > MAX_ORDER_TOTAL_KOPECKS && <p className="notice">Сумма превышает лимит одного заказа.</p>}
  </div>;
}

function PriceHistory({ config }: { config: AdminPricing }) {
  const [key, setKey] = useState('');
  const [since, setSince] = useState('');
  const keys = new Set(['install.default', 'fazer.default', 'wata.markup', ...Object.keys(config.rules),
    ...config.apps.map((app) => 'install.app.' + app.id), ...MARKUP_CATEGORIES.map((category) => 'fazer.category.' + category)]);
  const from = since ? new Date(since + 'T00:00:00') : null;
  const history = useInfiniteQuery({
    queryKey: ['price-history', key, since], initialPageParam: 0,
    queryFn: ({ pageParam }) => {
      const search = new URLSearchParams();
      if (pageParam) search.set('before', String(pageParam));
      if (key) search.set('key', key);
      if (from && Number.isFinite(from.getTime())) search.set('from', from.toISOString());
      return api<PriceAudit[]>('/pricing/history?' + search.toString());
    },
    getNextPageParam: (last) => last.length === ADMIN_PRICE_PAGE_SIZE ? last.at(-1)?.version : undefined,
  });
  const rows = history.data?.pages.flatMap((page) => page.flatMap((revision) => revision.changes
    .map((change) => ({ ...change, at: revision.at, actor: revision.actor, version: revision.version })))) ?? [];
  if (key) keys.add(key);
  for (const row of rows) keys.add(row.key);
  return <section aria-label="История цен">
    <div className="filters">
      <label>Правило <select value={key} onChange={(e) => setKey(e.target.value)}>
        <option value="">Все</option>{[...keys].map((rule) => <option key={rule} value={rule}>{ruleName(config, rule)}</option>)}
      </select></label>
      <label>С даты <input type="date" value={since} onChange={(e) => setSince(e.target.value)} /></label>
    </div>
    {history.isPending && <p className="empty" role="status">Загружаем историю…</p>}
    {history.isError && <p role="alert" className="notice">{history.error.message} <button onClick={() => void history.refetch()}>Повторить</button></p>}
    {history.isSuccess && !rows.length && <p className="empty">В истории нет подходящих изменений.</p>}
    {rows.length > 0 && <div className="table-region"><table className="history-table">
      <thead><tr><th>Правило</th><th>Было</th><th>Стало</th><th>Автор</th><th>Время</th></tr></thead>
      <tbody>{rows.map((row) => <tr key={`${row.version}-${row.key}`}><td>{ruleName(config, row.key)}</td>
        <td>{displayRule(row.key, row.before)}</td><td>{displayRule(row.key, row.after)}</td><td>{row.actor}</td>
        <td className="numeric">{date(row.at)}</td></tr>)}</tbody>
    </table></div>}
    {history.hasNextPage && <div className="pagination"><button disabled={history.isFetchingNextPage}
      onClick={() => void history.fetchNextPage()}>Показать ещё</button></div>}
  </section>;
}
