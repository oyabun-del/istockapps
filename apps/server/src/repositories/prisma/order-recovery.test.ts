import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { expect, it } from 'vitest';
import { createPrismaRepositories } from './prisma-repositories.js';

const url = process.env.ORDER_TEST_DATABASE_URL;

it.skipIf(!url)('selects due invoices before applying the batch limit and paginates filtered buyer history', async () => {
  const db = new PrismaClient({ datasourceUrl: url });
  const repos = createPrismaRepositories(db);
  const key = randomUUID();
  const userId = -parseInt(key.replaceAll('-', '').slice(0, 12), 16);
  const due = new Date('2000-01-01T00:00:00Z');
  const later = new Date(due.getTime() + 15_000);
  await db.user.create({ data: { id: userId, firstName: 'Order recovery test' } });
  try {
    await db.order.createMany({ data: Array.from({ length: 101 }, (_, index) => ({
      userId, paymentId: `${key}:${index}`, paymentOrderId: `${key}:${index}`,
      status: 'awaiting_payment', paymentMethod: 'SBP', amountKopecks: 100, subtotalKopecks: 100,
      nextPaymentSyncAt: due, createdAt: due,
    })) });
    const batch = await repos.orders.listForPaymentSync(['awaiting_payment'], due, due, 100);
    expect(batch).toHaveLength(100);
    const firstIds = batch.map((order) => order.id);
    await db.order.updateMany({ where: { userId, id: { in: firstIds } }, data: { nextPaymentSyncAt: later } });
    const next = await repos.orders.listForPaymentSync(['awaiting_payment'], due, later, 100);
    expect(next[0]?.paymentOrderId).toBe(key + ':100');

    await db.order.updateMany({ where: { userId, id: { not: firstIds[0] } }, data: { status: 'completed' } });
    const active = await repos.orders.historyPage(userId, ['awaiting_payment'], undefined, 51);
    expect(active.page.map((order) => order.id)).toEqual([firstIds[0]]);
    expect(active.totals).toEqual(expect.arrayContaining([{ status: 'completed', count: 100 }]));
    const archive = await repos.orders.historyPage(userId, ['completed'], undefined, 50);
    const rest = await repos.orders.historyPage(userId, ['completed'], archive.page.at(-1)!.id, 50);
    expect(new Set([...archive.page, ...rest.page].map((order) => order.id)).size).toBe(100);
  } finally {
    await db.order.deleteMany({ where: { userId } });
    await db.user.delete({ where: { id: userId } });
    await db.$disconnect();
  }
});

it.skipIf(!url)('rolls back a refund if its event fails, then commits one event on concurrent retries', async () => {
  const db = new PrismaClient({ datasourceUrl: url });
  const repos = createPrismaRepositories(db);
  const paymentId = randomUUID();
  const userId = -BigInt('0x' + paymentId.replaceAll('-', '').slice(0, 12));
  const order = await db.order.create({ data: {
    user: { create: { id: userId, firstName: 'Refund integration test' } },
    paymentOrderId: randomUUID(), paymentId, status: 'awaiting_payment', paymentMethod: 'SBP',
    amountKopecks: 100, subtotalKopecks: 100,
  } });
  try {
    const eventKey = `refund:${order.id}`;
    const conflict = await db.orderEvent.create({ data: { orderId: order.id, eventKey, type: 'test-conflict' } });
    const at = new Date();
    const refund = () => repos.orders.refund(order.id, paymentId, false, at);
    await expect(refund()).rejects.toMatchObject({ code: 'P2002' });
    expect((await repos.orders.findById(order.id))?.status).toBe('awaiting_payment');

    await db.orderEvent.delete({ where: { id: conflict.id } });
    const attempts = await Promise.all([refund(), refund()]);
    expect(attempts.filter(Boolean)).toHaveLength(1);
    expect((await repos.orders.findById(order.id))?.status).toBe('refunded');
    expect(await db.orderEvent.findMany({ where: { orderId: order.id } })).toMatchObject([
      { type: 'refunded', eventKey, createdAt: at },
    ]);
  } finally {
    await db.orderEvent.deleteMany({ where: { orderId: order.id } });
    await db.order.delete({ where: { id: order.id } });
    await db.user.delete({ where: { id: userId } });
    await db.$disconnect();
  }
});
