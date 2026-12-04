import { ADMIN_FULFILLMENT_STATES, ADMIN_ORDER_SOURCES, ADMIN_PAYMENT_STATES,
  type AdminOrder, type AdminOrderDetail, type AdminOrdersPage } from '@istock/shared';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { useState, type FormEvent, type ReactNode } from 'react';
import { Link, useLocation, useParams, useSearchParams } from 'react-router-dom';
import { api } from './api.js';
import { date, eventLabel, fulfillmentLabel, issueLabel, methodLabel, paymentLabel, rub, sourceLabel, time } from './order-labels.js';

const queues = [['all', 'Все'], ['active', 'В работе'], ['attention', 'Требуют внимания'], ['error', 'Ошибки']] as const;
const filters = ['source', 'payment', 'fulfillment', 'sandbox', 'queue', 'q'] as const;

function dateBound(raw: string | null, end = false) {
  if (!raw || !/^\d{4}-\d{2}-\d{2}$/.test(raw)) return null;
  const value = new Date(raw + 'T00:00:00');
  if (!Number.isFinite(value.getTime())) return null;
  if (end) value.setDate(value.getDate() + 1);
  return value.toISOString();
}

function ordersQuery(params: URLSearchParams) {
  const query = new URLSearchParams();
  for (const key of filters) {
    const value = params.get(key);
    if (value) query.set(key, value);
  }
  const from = dateBound(params.get('start'));
  const to = dateBound(params.get('end'), true);
  if (from) query.set('from', from);
  if (to) query.set('to', to);
  return query.toString();
}

export function OrdersPage() {
  const { source, id } = useParams();
  const { search } = useLocation();
  const [params, setParams] = useSearchParams();
  const query = ordersQuery(params);
  const feed = useInfiniteQuery({
    queryKey: ['orders', query], initialPageParam: '',
    queryFn: ({ pageParam }) => {
      const request = new URLSearchParams(query);
      if (pageParam) request.set('cursor', pageParam);
      return api<AdminOrdersPage>('/orders?' + request.toString());
    },
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    refetchInterval: (state) => (state.state.data?.pages.length ?? 0) <= 3 ? 25_000 : false,
  });
  const orders = feed.data?.pages.flatMap((page) => page.orders) ?? [];
  const selected = source && id ? { source, id } : null;
  const update = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next);
  };

  return <div className={`orders-layout${selected ? ' has-detail' : ''}`}>
    <section className="order-queue" aria-label="Журнал заказов">
      <header className="page-header">
        <div><h1>Заказы</h1>{feed.dataUpdatedAt > 0 && <span className="muted freshness">Обновлено в <span className="numeric">{time(feed.dataUpdatedAt)}</span></span>}</div>
        <Search key={params.get('q')} initial={params.get('q') ?? ''} onSearch={(value) => update('q', value)} />
      </header>
      <div className="view-tabs" aria-label="Очередь заказов">
        {queues.map(([value, name]) => <button key={value} type="button" aria-pressed={(params.get('queue') ?? 'all') === value}
          onClick={() => update('queue', value === 'all' ? '' : value)}>{name}</button>)}
      </div>
      <div className="filters" aria-label="Фильтры">
        <Filter label="Направление" value={params.get('source')} onChange={(v) => update('source', v)}>
          {ADMIN_ORDER_SOURCES.map((v) => <option key={v} value={v}>{sourceLabel[v]}</option>)}
        </Filter>
        <Filter label="Оплата" value={params.get('payment')} onChange={(v) => update('payment', v)}>
          {ADMIN_PAYMENT_STATES.map((v) => <option key={v} value={v}>{paymentLabel[v]}</option>)}
        </Filter>
        <Filter label="Исполнение" value={params.get('fulfillment')} onChange={(v) => update('fulfillment', v)}>
          {ADMIN_FULFILLMENT_STATES.map((v) => <option key={v} value={v}>{fulfillmentLabel[v]}</option>)}
        </Filter>
        <Filter label="Среда" value={params.get('sandbox')} onChange={(v) => update('sandbox', v)} defaultLabel="Рабочие">
          <option value="test">Тестовые</option><option value="all">Все среды</option>
        </Filter>
        <label>С даты <input type="date" value={params.get('start') ?? ''} onChange={(e) => update('start', e.target.value)} /></label>
        <label>По дату <input type="date" value={params.get('end') ?? ''} onChange={(e) => update('end', e.target.value)} /></label>
        {params.size > 0 && <button className="quiet" type="button" onClick={() => setParams({})}>Сбросить</button>}
      </div>
      {feed.isError && <p className="notice" role="alert">{feed.error.message} <button type="button" onClick={() => void feed.refetch()}>Повторить</button></p>}
      {feed.isPending && <p className="empty" role="status">Загружаем заказы…</p>}
      {feed.isSuccess && !orders.length && <p className="empty">Заказы не найдены. Проверьте номер или измените фильтры.</p>}
      {orders.length > 0 && <div className="table-region">
        <table className="orders-table" aria-label="Заказы">
          <thead><tr><th>Заказ</th><th>Товар</th><th className="money">Сумма</th><th>Оплата</th><th>Исполнение</th><th>Создан</th></tr></thead>
          <tbody>{orders.map((order) => <OrderRow key={`${order.source}-${order.id}`} order={order} search={search}
            active={selected?.source === order.source && selected?.id === order.id} />)}</tbody>
        </table>
      </div>}
      {feed.hasNextPage && <div className="pagination"><button type="button" disabled={feed.isFetchingNextPage} onClick={() => void feed.fetchNextPage()}>
        {feed.isFetchingNextPage ? 'Загрузка…' : 'Показать ещё'}
      </button></div>}
    </section>
    {selected && <OrderDetail {...selected} search={search} />}
  </div>;
}

function Filter({ label, value, onChange, children, defaultLabel = 'Все' }: {
  label: string; value: string | null; onChange: (value: string) => void; children: ReactNode; defaultLabel?: string;
}) {
  return <label>{label}<select value={value ?? ''} onChange={(event) => onChange(event.target.value)}>
    <option value="">{defaultLabel}</option>{children}
  </select></label>;
}

function Search({ initial, onSearch }: { initial: string; onSearch: (value: string) => void }) {
  const [value, setValue] = useState(initial);
  function submit(event: FormEvent) { event.preventDefault(); onSearch(value.trim()); }
  return <form className="search" role="search" onSubmit={submit}>
    <input type="search" value={value} aria-label="Поиск заказов" placeholder="Номер, UUID или @username" maxLength={120}
      onChange={(e) => setValue(e.target.value)} />
    <button type="submit">Найти</button>
  </form>;
}

function statusTone(value: string) {
  if (value === 'paid' || value === 'completed') return 'success';
  if (value === 'review') return 'warning';
  return value === 'failed' ? 'danger' : 'neutral';
}

function Status({ value, label }: { value: string; label: string }) {
  return <span className={`status ${statusTone(value)}`}>{label}</span>;
}

function OrderRow({ order, search, active }: { order: AdminOrder; search: string; active: boolean }) {
  const reference = order.source === 'wata' ? order.id.slice(0, 8) : '#' + order.id;
  return <tr className={active ? 'selected' : undefined}>
    <td data-label="Заказ"><Link className="order-link numeric" to={`/orders/${order.source}/${order.id}${search}`} aria-current={active ? 'page' : undefined}
      title={order.id}>{reference}</Link><span className="subline">{sourceLabel[order.source]}</span></td>
    <td data-label="Товар"><span className="product-name">{order.title}</span>
      {order.sandbox && <span className="subline">Тестовый</span>}</td>
    <td data-label="Сумма" className="numeric money">{order.amountStars === null ? rub(order.amountKopecks) : `${order.amountStars} XTR`}</td>
    <td data-label="Оплата"><Status value={order.payment} label={paymentLabel[order.payment]} /></td>
    <td data-label="Исполнение"><Status value={order.fulfillment} label={fulfillmentLabel[order.fulfillment]} />
      {order.issue && <span className={`subline ${order.error ? 'text-danger' : 'text-warning'}`}>{issueLabel[order.issue] ?? 'Требует внимания'}</span>}</td>
    <td data-label="Создан" className="muted numeric">{date(order.createdAt)}</td>
  </tr>;
}

function OrderDetail({ source, id, search }: { source: string; id: string; search: string }) {
  const detail = useQuery({ queryKey: ['order', source, id], queryFn: () => api<AdminOrderDetail>(`/orders/${encodeURIComponent(source)}/${encodeURIComponent(id)}`),
    refetchInterval: 25_000 });
  const order = detail.data;
  return <aside className="order-detail" aria-label="Карточка заказа">
    <header className="detail-header"><h2>{source === 'wata' ? 'Заказ WATA' : `Заказ № ${id}`}</h2>
      <Link to={'/orders' + search}>К списку</Link></header>
    {detail.isPending && <p role="status" className="muted">Загружаем карточку…</p>}
    {detail.isError && <p role="alert" className="notice">{detail.error.message} <button onClick={() => void detail.refetch()}>Повторить</button></p>}
    {order && <>
      <div className="detail-states">
        <div><span className="muted">Оплата</span><Status value={order.payment} label={paymentLabel[order.payment]} /></div>
        <div><span className="muted">Исполнение</span><Status value={order.fulfillment} label={fulfillmentLabel[order.fulfillment]} /></div>
      </div>
      {order.issue && <p className={`notice${order.error ? ' danger' : ''}`}>{issueLabel[order.issue] ?? 'Требует внимания'}</p>}
      <dl className="order-meta">
        <dt>Заказ</dt><dd className="numeric">{order.id}</dd>
        <dt>Сумма</dt><dd className="numeric">{rub(order.amountKopecks)}{order.amountStars === null ? '' : ` · ${order.amountStars} XTR`}</dd>
        <dt>Способ оплаты</dt><dd>{methodLabel[order.method] ?? order.method}</dd>
        {order.username && <><dt>{order.source === 'wata' ? 'Получатель' : 'Покупатель'}</dt><dd>@{order.username}</dd></>}
        {order.buyerId && <><dt>Telegram ID</dt><dd className="numeric">{order.buyerId}</dd></>}
        <dt>Статус источника</dt><dd>{order.rawStatus}</dd>
        <dt>Создан</dt><dd className="numeric">{date(order.createdAt)}</dd>
        <dt>Обновлён</dt><dd className="numeric">{date(order.updatedAt)}</dd>
        {order.nextCheckAt && <><dt>Следующая сверка</dt><dd className="numeric">{date(order.nextCheckAt)}</dd></>}
        {order.deadline && <><dt>Срок выдачи</dt><dd className="numeric">{date(order.deadline)}</dd></>}
        {order.paymentRef && <><dt>ID платежа</dt><dd className="numeric">{order.paymentRef}</dd></>}
        {order.fulfillmentRef && <><dt>ID у поставщика</dt><dd className="numeric">{order.fulfillmentRef}</dd></>}
        {order.sandbox && <><dt>Среда</dt><dd>Тестовая</dd></>}
      </dl>
      <h3>Состав заказа</h3>
      <ul className="items">{order.items.length ? order.items.map((item, index) => <li key={index}><span>{item.name}</span>
        <span className="numeric">{rub(item.priceKopecks - item.discountKopecks)}</span></li>) : <li>{order.title}</li>}</ul>
      <h3>История событий</h3>
      {order.events.length ? <ol className="timeline">{order.events.map((event, index) => <li key={`${event.at}-${index}`}>
        <span>{eventLabel[event.type] ?? event.type}</span><time dateTime={event.at} className="muted numeric">{date(event.at)}</time>
      </li>)}</ol> : <p className="muted">Записей в истории пока нет.</p>}
    </>}
  </aside>;
}
