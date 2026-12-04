import { Prisma, type PrismaClient } from '@prisma/client';
import type { AdminOrder, AdminOrderDetail, AdminSource } from '@istock/shared';
import { orderCursor, type AdminOrderQuery, type AdminOrders } from '../../services/admin-orders.js';
import type { DeliveryStep } from '../../services/delivery-service.js';

type Row = Omit<AdminOrder, 'createdAt' | 'updatedAt' | 'title' | 'error'> & {
  createdAt: Date;
  updatedAt: Date;
  title: string | null;
  starsCount: number | null;
  nextCheckAt: Date | null;
  deadline: Date | null;
  paymentRef: string | null;
  fulfillmentRef: string | null;
};

const deliverySteps = ['delivery', 'credentials', 'code_wait_start', 'code_wait_status'] satisfies DeliveryStep[];
const deliveryIssues = deliverySteps.flatMap((step) => ['unavailable', 'expired', 'revoked', 'rate_limit'].map((reason) => `installios_${step}_${reason}`));
const ERROR_CODES = [
  'amount_mismatch', 'payment_create_failed', 'payment_failed', 'wata_create_refused', 'wata_failed',
  'fazer_supplier_failed', 'fazer_reference_mismatch',
  ...deliveryIssues.filter((code) => !code.endsWith('_rate_limit')),
];

function normalizedOrders(record?: { source: AdminSource; id: string }) {
  const nativeFilter = !record ? Prisma.empty : record.source === 'wata' ? Prisma.sql`WHERE FALSE`
    : Prisma.sql`WHERE o.id = ${Number(record.id)}`;
  const wataFilter = !record ? Prisma.empty : record.source !== 'wata' ? Prisma.sql`WHERE FALSE`
    : Prisma.sql`WHERE w.id = ${record.id}::uuid`;
  return Prisma.sql`
  WITH native AS (
    SELECT o.*, u."username", o."digitalState" IS NOT NULL OR o."digitalRequest" IS NOT NULL AS digital
    FROM "Order" o JOIN "User" u ON u."id" = o."userId" ${nativeFilter}
  ), orders AS (
    SELECT CASE WHEN o.digital THEN 'fazer' ELSE 'install' END AS source, o.id::text AS id,
      lpad(o.id::text, 10, '0') AS "sortId", o.status AS "rawStatus",
      CASE WHEN o.status = 'refunded' THEN 'refunded'
           WHEN o."paidAt" IS NOT NULL OR o.status IN ('paid', 'download_confirmed', 'credentials_issued', 'completed') THEN 'paid'
           WHEN o.status = 'failed' THEN 'failed'
           WHEN o.status IN ('cancelled', 'expired') THEN 'closed'
           WHEN o.status = 'awaiting_payment' THEN 'pending' ELSE 'unknown' END AS payment,
      CASE WHEN o.status IN ('refunded', 'failed', 'cancelled', 'expired') THEN 'closed'
           WHEN o.status = 'awaiting_payment' THEN 'waiting'
           WHEN o.status = 'completed' OR o."digitalState" = 'completed' THEN 'completed'
           WHEN o."digitalState" = 'review' THEN 'review'
           WHEN o."digitalState" = 'queued' THEN 'queued'
           WHEN o."digitalState" IN ('submitting', 'processing') THEN 'processing'
           WHEN o.digital THEN 'unknown'
           WHEN o.status = 'paid' THEN 'download'
           WHEN o.status IN ('download_confirmed', 'credentials_issued') THEN 'activation' ELSE 'unknown' END AS fulfillment,
      o."paymentMethod" AS method, o."amountKopecks", o."amountStars", o."userId"::text AS "buyerId", o.username,
      o."isSandbox" AS sandbox, o."createdAt", o."updatedAt", NULL::integer AS "starsCount",
      CASE WHEN o.status = 'awaiting_payment' AND o."paymentMethod" <> 'XTR' THEN o."nextPaymentSyncAt"
           WHEN o.status = 'paid' THEN o."digitalNextAt" ELSE NULL END AS "nextCheckAt",
      o."deliveryExpiresAt" AS deadline, o."paymentId" AS "paymentRef",
      coalesce(o."digitalRef", o."deliveryRef") AS "fulfillmentRef",
      CASE WHEN o.status = 'awaiting_payment' THEN (
             SELECT e.type FROM "OrderEvent" e WHERE e."orderId" = o.id AND e.type IN ('amount_mismatch', 'payment_review')
             ORDER BY e.id DESC LIMIT 1
           )
           WHEN o.status = 'failed' AND o."paidAt" IS NULL THEN CASE WHEN EXISTS (
             SELECT 1 FROM "OrderEvent" e WHERE e."orderId" = o.id AND e.type = 'payment_create_failed'
           ) THEN 'payment_create_failed' ELSE 'payment_failed' END
           WHEN o.status = 'paid' AND o.digital THEN coalesce(o."adminDigitalIssue",
             CASE WHEN o."digitalState" = 'review' THEN 'fazer_review' END)
           WHEN o.status IN ('paid', 'download_confirmed', 'credentials_issued') THEN coalesce(o."adminDeliveryIssue",
             CASE WHEN o."deliveryExpiresAt" < CURRENT_TIMESTAMP THEN 'delivery_overdue' END) END AS issue
    FROM native o
    UNION ALL
    SELECT 'wata', w.id::text, w.id::text, w.state,
      CASE WHEN w.state IN ('Paid', 'Success') THEN 'paid' WHEN w.state = 'Refunded' THEN 'refunded'
           WHEN w.state = 'Review' THEN 'review' WHEN w.state = 'Pending' THEN 'pending'
           WHEN w."adminIssue" = 'wata_create_refused' THEN 'failed' ELSE 'unknown' END,
      CASE WHEN w.state = 'Success' THEN 'completed' WHEN w.state = 'Paid' THEN 'processing'
           WHEN w.state = 'Refunded' OR w."adminIssue" = 'wata_create_refused' THEN 'closed' WHEN w.state = 'Fail' THEN 'failed'
           WHEN w.state IN ('Review', 'Uncertain') THEN 'review' WHEN w.state IN ('Pending', 'Creating') THEN 'waiting'
           ELSE 'unknown' END,
      'WATA', w."amountKopecks", NULL::integer, NULL::text, w.username, false, w."createdAt", w."updatedAt", w.count,
      w."nextSyncAt", NULL::timestamp, NULL::text, NULL::text,
      coalesce(w."adminIssue", CASE WHEN w.state = 'Review' THEN 'wata_review'
           WHEN w.state = 'Uncertain' THEN 'wata_create_uncertain' WHEN w.state = 'Fail' THEN 'wata_failed'
           WHEN w.state = 'Creating' AND w."createdAt" < CURRENT_TIMESTAMP - interval '2 minutes' THEN 'wata_create_uncertain' END)
    FROM "WataStarsOrder" w ${wataFilter}
  )`;
}

function where(query: AdminOrderQuery): Prisma.Sql {
  const clauses: Prisma.Sql[] = [Prisma.sql`TRUE`];
  if (query.source) clauses.push(Prisma.sql`source = ${query.source}`);
  if (query.payment) clauses.push(Prisma.sql`payment = ${query.payment}`);
  if (query.fulfillment) clauses.push(Prisma.sql`fulfillment = ${query.fulfillment}`);
  if (query.from) clauses.push(Prisma.sql`"createdAt" >= ${new Date(query.from)}::timestamp`);
  if (query.to) clauses.push(Prisma.sql`"createdAt" < ${new Date(query.to)}::timestamp`);
  if (query.sandbox !== 'all') clauses.push(Prisma.sql`sandbox = ${query.sandbox === 'test'}`);
  if (query.queue === 'active') clauses.push(Prisma.sql`fulfillment NOT IN ('completed', 'closed', 'failed')`);
  if (query.queue === 'attention') clauses.push(Prisma.sql`issue IS NOT NULL`);
  if (query.queue === 'error') clauses.push(Prisma.sql`issue IN (${Prisma.join(ERROR_CODES)})`);
  if (query.q) {
    const search = query.q.toLowerCase();
    if (search.startsWith('#')) clauses.push(Prisma.sql`source <> 'wata' AND id = ${search.slice(1)}`);
    else {
      const shortUuid = /^[a-f0-9]{8}$/.test(search) ? Prisma.sql`OR (source = 'wata' AND id LIKE ${search + '%'})` : Prisma.empty;
      clauses.push(Prisma.sql`(id = ${search} OR "buyerId" = ${search} OR lower(username) = ${search.replace(/^@/, '')} ${shortUuid})`);
    }
  }
  if (query.cursor) {
    const { createdAt, source, id } = query.cursor;
    const sortId = source === 'wata' ? id : id.padStart(10, '0');
    const time = new Date(createdAt);
    clauses.push(Prisma.sql`"createdAt" <= ${time}::timestamp`);
    clauses.push(Prisma.sql`("createdAt", source, "sortId") < (${time}::timestamp, ${source}, ${sortId})`);
  }
  return Prisma.join(clauses, ' AND ');
}

function summary(row: Row): AdminOrder {
  const { source, id, rawStatus, payment, fulfillment, method, amountKopecks, amountStars, buyerId,
    username, sandbox, issue } = row;
  return { source, id, rawStatus, payment, fulfillment, method, amountKopecks, amountStars, buyerId, username, sandbox, issue,
    error: issue !== null && ERROR_CODES.includes(issue), createdAt: row.createdAt.toISOString(), updatedAt: row.updatedAt.toISOString(),
    title: row.starsCount === null ? row.title ?? 'Заказ' : `${row.starsCount} Telegram Stars` };
}

const events = [
  'created', 'paid', 'completed', 'failed', 'expired', 'cancelled', 'refunded', 'payment_create_failed', 'amount_mismatch',
  'payment_review', 'delivery_created', 'download_confirmed', 'credentials_issued', 'code_wait_started', 'code_received',
  'code_skipped', 'fazer_submitting', 'fazer_processing', 'fazer_completed', 'fazer_review', 'fazer_timeout',
  'fazer_uncertain', 'fazer_reference_mismatch', 'fazer_supplier_failed', 'fazer_unavailable',
  ...deliveryIssues,
];

const timeline = {
  select: { type: true, createdAt: true } as const,
  orderBy: [{ createdAt: 'desc' as const }, { id: 'desc' as const }], take: 100,
};

export class PrismaAdminOrders implements AdminOrders {
  constructor(private readonly db: PrismaClient) {}

  async recordDeliveryIssue(orderId: number, step: DeliveryStep, issue: string | null): Promise<void> {
    await this.db.order.updateMany({
      where: { id: orderId, status: { in: ['paid', 'download_confirmed', 'credentials_issued'] },
        ...(issue === null ? { adminDeliveryIssue: { startsWith: `installios_${step}_` } }
          : { OR: [{ adminDeliveryIssue: null }, { adminDeliveryIssue: { not: issue } }] }) },
      data: { adminDeliveryIssue: issue },
    });
  }

  async list(query: AdminOrderQuery) {
    const rows = await this.db.$queryRaw<Row[]>(Prisma.sql`${normalizedOrders()}, page AS (
      SELECT * FROM orders WHERE ${where(query)} ORDER BY "createdAt" DESC, source DESC, "sortId" DESC LIMIT ${query.limit + 1}
    ) SELECT page.*, items.title FROM page LEFT JOIN LATERAL (
      SELECT app."appName" || CASE WHEN app.count > 1 THEN ' +' || (app.count - 1)::text ELSE '' END AS title
      FROM (SELECT "appName", count(*) OVER () AS count FROM "OrderItem"
        WHERE "orderId" = CASE WHEN page.source <> 'wata' THEN page.id::integer END ORDER BY id LIMIT 1) app
    ) items ON TRUE ORDER BY page."createdAt" DESC, page.source DESC, page."sortId" DESC`);
    const orders = rows.slice(0, query.limit).map(summary);
    return { orders, nextCursor: rows.length > query.limit ? orderCursor(orders.at(-1)!) : null };
  }

  async detail(source: AdminSource, id: string): Promise<AdminOrderDetail | null> {
    const key = source === 'wata' ? id.toLowerCase() : id;
    const [row] = await this.db.$queryRaw<Row[]>(Prisma.sql`${normalizedOrders({ source, id: key })}
      SELECT orders.*, NULL::text AS title FROM orders WHERE source = ${source}`);
    if (!row) return null;
    const [items, history] = source === 'wata'
      ? [[], await this.db.wataAdminEvent.findMany({ ...timeline, where: { orderId: key } })] as const
      : await this.nativeDetail(Number(key));
    return { ...summary({ ...row, title: items[0]?.appName ?? null }),
      items: items.map((item) => ({ name: item.appName, priceKopecks: item.priceKopecks, discountKopecks: item.discountKopecks })),
      events: history.map(({ type, createdAt }) => ({ type, at: createdAt.toISOString() })),
      nextCheckAt: row.nextCheckAt?.toISOString() ?? null, deadline: row.deadline?.toISOString() ?? null,
      paymentRef: row.paymentRef, fulfillmentRef: row.fulfillmentRef };
  }

  private nativeDetail(orderId: number) {
    return Promise.all([
      this.db.orderItem.findMany({ where: { orderId }, orderBy: { id: 'asc' },
        select: { appName: true, priceKopecks: true, discountKopecks: true } }),
      this.db.orderEvent.findMany({ ...timeline, where: { orderId, type: { in: events } } }),
    ]);
  }
}
