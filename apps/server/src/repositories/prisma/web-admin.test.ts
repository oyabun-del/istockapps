import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { expect, it } from 'vitest';
import { AdminAccess } from '../../services/admin-access.js';
import { readOrderCursor } from '../../services/admin-orders.js';
import { Pricing } from '../../services/admin-pricing.js';
import { PrismaAdminGrants } from './admin-grants.js';
import { PrismaAdminOrders } from './admin-orders.js';
import { PrismaAdminPrices } from './admin-prices.js';

const url = process.env.ADMIN_TEST_DATABASE_URL;

it.skipIf(!url)('pages mixed orders at the same timestamp and returns provider diagnostics without private data', async () => {
  const db = new PrismaClient({ datasourceUrl: url });
  const key = randomUUID();
  const userId = -BigInt('0x' + key.replaceAll('-', '').slice(0, 12));
  const username = 'fixture_' + key.slice(0, 8);
  const createdAt = new Date('2026-12-01T10:00:00Z');
  const query = { q: '@' + username, sandbox: 'all' as const, queue: 'all' as const, limit: 1 };
  try {
    await db.user.create({ data: { id: userId, firstName: 'Fixture', username } });
    const shared = { userId, status: 'paid', paymentMethod: 'SBP', amountKopecks: 19_900, subtotalKopecks: 19_900,
      paymentUrl: 'https://example.test/fixture-payment', createdAt, paidAt: createdAt };
    const install = await db.order.create({ data: { ...shared, paymentOrderId: key + '-install',
      items: { create: { appId: 'demo', appName: 'Пример', appIconUrl: '', priceKopecks: 19_900 } } } });
    const fazer = await db.order.create({ data: { ...shared, paymentOrderId: key + '-fazer', digitalState: 'queued' } });
    await db.order.update({ where: { id: fazer.id }, data: { digitalState: 'review', adminDigitalIssue: 'fazer_supplier_failed' } });
    const wata = await db.wataStarsOrder.create({ data: { id: randomUUID(), checkoutId: randomUUID(), ownerHash: key,
      username, count: 100, amountKopecks: 18_900, state: 'Creating', createdAt, paymentUrl: shared.paymentUrl } });
    await db.wataStarsOrder.update({ where: { id: wata.id }, data: { state: 'Review' } });

    const view = new PrismaAdminOrders(db);
    const first = await view.list(query);
    const second = await view.list({ ...query, cursor: readOrderCursor(first.nextCursor!) });
    const third = await view.list({ ...query, cursor: readOrderCursor(second.nextCursor!) });
    expect([first.orders[0]?.id, second.orders[0]?.id, third.orders[0]?.id]).toEqual([wata.id, String(install.id), String(fazer.id)]);
    expect(third.nextCursor).toBeNull();
    expect((await view.list({ ...query, payment: 'paid', queue: 'error' })).orders).toMatchObject([
      { id: String(fazer.id), payment: 'paid', fulfillment: 'review', error: true },
    ]);
    expect((await view.list({ ...query, sandbox: 'test' })).orders).toEqual([]);
    const details = await view.detail('wata', wata.id);
    expect(details).toMatchObject({ payment: 'review', fulfillment: 'review', issue: 'wata_review',
      events: [{ type: 'wata_Review' }, { type: 'wata_Creating' }] });
    expect(JSON.stringify(details)).not.toContain(key);
    expect(JSON.stringify(details)).not.toContain(shared.paymentUrl);
    expect((await view.detail('fazer', String(fazer.id)))?.events.map((event) => event.type)).toEqual([
      'fazer_supplier_failed', 'fazer_review',
    ]);
    await view.recordDeliveryIssue(install.id, 'delivery', 'installios_delivery_unavailable');
    const problem = await view.detail('install', String(install.id));
    expect(problem).toMatchObject({ issue: 'installios_delivery_unavailable', error: true });
    await view.recordDeliveryIssue(install.id, 'delivery', null);
    expect(await view.detail('install', String(install.id))).toMatchObject({ issue: null,
      events: [{ type: 'installios_delivery_unavailable' }] });
  } finally {
    await db.$disconnect();
  }
});

it.skipIf(!url)('consumes just one link under concurrency and expires browser grants', async () => {
  const db = new PrismaClient({ datasourceUrl: url });
  let now = new Date();
  const ids = [42];
  const access = new AdminAccess(new PrismaAdminGrants(db), ids, 'https://shop.example.test', () => now);
  try {
    expect(await access.link(7)).toBeNull();
    const extract = (url: string) => new URLSearchParams(new URL(url).hash.slice(1)).get('login')!;
    const token = extract((await access.link(42))!);
    const results = await Promise.all([access.exchange(token), access.exchange(token)]);
    const session = results.find((result) => result !== null)!;
    expect(results.filter(Boolean)).toHaveLength(1);
    expect(await access.identify(session)).toBe(42);
    ids.pop();
    expect(await access.identify(session)).toBeNull();
    ids.push(42);
    const short = extract((await access.link(42))!);
    now = new Date(now.getTime() + 6 * 60_000);
    expect(await access.exchange(short)).toBeNull();
    await access.revoke(session);
    expect(await access.identify(session)).toBeNull();
  } finally {
    await db.$disconnect();
  }
});

it.skipIf(!url)('keeps an atomic price and audit revision when two administrators publish at once', async () => {
  const db = new PrismaClient({ datasourceUrl: url });
  try {
    const store = new PrismaAdminPrices(db);
    const pricing = new Pricing(store, { 'install.default': 19_900 });
    const initial = await pricing.current();
    const key = 'install.app.fixture-' + randomUUID();
    const competing = await Promise.allSettled([
      pricing.publish(42, initial.version, [{ key, value: 25_500 }]),
      pricing.publish(43, initial.version, [{ key, value: 27_500 }]),
    ]);
    expect(competing.filter(({ status }) => status === 'fulfilled')).toHaveLength(1);
    const live = await pricing.current();
    expect(live.version).toBe(initial.version + 1);
    expect((await pricing.history())[0]).toMatchObject({ actor: live.actor, changes: [{ key, before: null, after: live.rules[key] }] });
    expect(await pricing.history({ key })).toMatchObject([{ version: live.version, changes: [{ key }] }]);
    expect(await pricing.history({ key: key + '-missing' })).toEqual([]);
  } finally {
    await db.$disconnect();
  }
});
