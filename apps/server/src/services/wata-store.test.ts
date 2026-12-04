import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import Fastify from 'fastify';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { wataStorefront, wataWebhook } from '../http/routes/wata-routes.js';
import { silentLogger } from '../lib/logger.js';
import type { WataStatus } from '../providers/wata-stars.js';
import { WataStore } from './wata-store.js';

// Use a separately migrated test database, never DATABASE_URL from the application.
const url = process.env.WATA_TEST_DATABASE_URL;
describe.skipIf(!url)('WATA browser checkout with PostgreSQL', () => {
  const db = new PrismaClient({ datasourceUrl: url });
  const ids: string[] = [];
  afterAll(async () => {
    await db.wataStarsOrder.deleteMany({ where: { id: { in: ids } } });
    await db.$disconnect();
  });

  function setup() {
    const api = { quote: vi.fn().mockResolvedValue(10_000), create: vi.fn().mockResolvedValue('https://pay.example/invoice'),
      status: vi.fn<() => Promise<WataStatus>>().mockResolvedValue('Pending'), decide: vi.fn().mockResolvedValue(undefined) };
    const notify = vi.fn().mockResolvedValue(undefined);
    const openStore = () => new WataStore(db.wataStarsOrder, api, async () => null, notify, 'https://shop.example', silentLogger);
    return { api, notify, openStore, store: openStore() };
  }

  it('submits one order across duplicate form posts and settles it through Review, Paid and Success', async () => {
    const { api, notify, store, openStore } = setup();
    api.quote.mockResolvedValue(250_000);
    const app = Fastify();
    await app.register(wataStorefront, { store, publicUrl: 'https://shop.example', support: 'https://t.me/support' });
    await app.register(wataWebhook, { store, api: { authentic: async (_body, sig) => sig === 'test' } });
    try {
      const start = await app.inject('/stars');
      expect(start.body).toContain('Купить Telegram Stars');
      const cookie = start.headers['set-cookie']!.toString().split(';')[0]!;
      const headers = { cookie, 'content-type': 'application/x-www-form-urlencoded' };
      const quote = await app.inject({ method: 'POST', url: '/stars/quote', headers, payload: 'username=%40Buyer&count=1500' });
      expect(quote.body).toContain('@buyer');
      const checkoutId = /name="checkoutId" value="([^"]+)"/.exec(quote.body)![1]!;
      const pay = (amount: number) => app.inject({ method: 'POST', url: '/stars/orders', headers,
        payload: `username=buyer&count=1500&amountKopecks=${amount}&checkoutId=${checkoutId}` });
      expect((await pay(1)).statusCode).toBe(409);
      const both = await Promise.all([pay(250_000), pay(250_000)]);
      expect(both.map((r) => r.statusCode)).toEqual([303, 303]);
      expect(api.create).toHaveBeenCalledTimes(1);
      const orderUrl = both[0]!.headers.location!;
      const id = orderUrl.split('/').pop()!;
      ids.push(id);
      expect(id).not.toBe(checkoutId);
      const mine = () => app.inject({ url: orderUrl, headers: { cookie } });
      expect((await mine()).body).toContain('https://pay.example/invoice');
      const stranger = await app.inject({ url: orderUrl, headers: { cookie: 'stars_session=' + randomUUID() } });
      expect(stranger.statusCode).toBe(404);
      expect(stranger.body).not.toContain('buyer');
      const hook = (sig: string) => app.inject({ method: 'POST', url: '/webhooks/wata',
        headers: { 'x-signature': sig }, payload: { orderId: id } });
      expect((await hook('bad')).statusCode).toBe(401);
      api.status.mockResolvedValue('Review');
      expect((await hook('test')).statusCode).toBe(200);
      await store.reconcile();
      expect(notify).toHaveBeenCalledOnce();
      expect((await mine()).body).toContain('Оплата на проверке');
      await store.review(id, 'confirm');
      await expect(store.review(id, 'reject')).rejects.toThrow();
      expect(api.decide).toHaveBeenCalledExactlyOnceWith(id, 'confirm');
      for (const [status, message] of [['Paid', 'Stars зачисляются'], ['Success', 'Stars зачислены'],
        ['Refunded', 'Платёж возвращён']] as const) {
        await hook('test');
        api.status.mockResolvedValue(status);
        await openStore().reconcile();
        expect((await mine()).body).toContain(message);
      }
      expect(await db.order.count({ where: { paymentOrderId: id } })).toBe(0);
    } finally { await app.close(); }
  });

  it('keeps the original merchant ID after an ambiguous create and recovers after restart', async () => {
    const { api, store, openStore } = setup();
    const input = { checkoutId: randomUUID(), username: 'buyer', count: 50, amountKopecks: 10_000 };
    api.create.mockRejectedValue(new Error('connection lost'));
    const { state, id } = await store.open('owner', input);
    ids.push(id);
    expect(state).toBe('Uncertain');
    await openStore().open('owner', input);
    expect(api.create).toHaveBeenCalledOnce();
    for (const status of ['Fail', 'Refunded'] as const) {
      api.status.mockResolvedValue(status);
      await store.wake(id);
      await openStore().reconcile();
      expect((await store.owned(id, 'owner')).state).toBe(status);
    }
  });
});
