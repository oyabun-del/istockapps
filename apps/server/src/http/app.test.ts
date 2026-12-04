import { createHmac } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { silentLogger } from '../lib/logger.js';
import { initDataSecret, signInitData } from '../lib/telegram-init-data.js';
import { MOCK_CODE_AFTER_POLLS } from '../providers/delivery/mock-delivery-provider.js';
import { CispayProvider } from '../providers/payment/cispay-provider.js';
import { PaymentRouter, type PaymentRoute } from '../providers/payment/payment-router.js';
import { PlategaProvider } from '../providers/payment/platega-provider.js';
import { CODE_POLL_MIN_INTERVAL_MS } from '../services/delivery-service.js';
import { DigitalShop } from '../services/digital-shop.js';
import { DigitalFulfillment, type DigitalJob } from '../services/digital-fulfillment.js';
import { OrderService } from '../services/order-service.js';
import { SubscriptionService } from '../services/subscription-service.js';
import { BOT_TOKEN, BUYER, OTHER_USER, createPaidOrder, createTestContext, type TestContext } from '../test/fixtures.js';
import { buildApp, type AppDeps } from './app.js';

const PLATEGA_MERCHANT_ID = '0192a4b8-0000-7000-8000-000000000001';
const PLATEGA_SECRET = 'platega-secret';
const PLATEGA_TRANSACTION_ID = '3fa85f64-5717-4562-b3fc-2c963f66afa6';

let ctx: TestContext;
let app: FastifyInstance;

function authHeader(user = BUYER): Record<string, string> {
  const initData = signInitData(
    {
      auth_date: String(Math.floor(Date.now() / 1000)),
      user: JSON.stringify({ id: user.id, first_name: user.firstName, username: user.username ?? undefined }),
    },
    BOT_TOKEN,
  );
  return { authorization: `tma ${initData}` };
}

function baseDeps(overrides: Partial<AppDeps> = {}): AppDeps {
  return {
    botToken: BOT_TOKEN,
    allowedOrigin: 'https://shop.example.com',
    links: { channelUrl: 'https://t.me/test_channel', supportUrl: 'https://t.me/support' },
    seller: null,
    deliveryLimits: { installSeconds: 43_200, activationSeconds: 21_600 },
    channel: ctx.channel,
    repos: ctx.repos,
    catalog: ctx.catalog,
    paymentWebhooks: [{ name: 'platega', methods: ['SBP'], provider: ctx.payments }],
    mockPayments: ctx.payments,
    orders: ctx.orders,
    checkout: ctx.checkout,
    delivery: ctx.deliveryService,
    subscription: ctx.subscription,
    ...overrides,
  };
}

beforeEach(async () => {
  ctx = createTestContext();
  ctx.members.set(BUYER.id, { status: 'member' });
  ctx.members.set(OTHER_USER.id, { status: 'member' });
  app = await buildApp(baseDeps());
});

afterEach(async () => {
  await app.close();
});

it('reports polling readiness separately from HTTP liveness', async () => {
  let ready = false;
  await app.close();
  app = await buildApp(baseDeps({ pollingReady: () => ready }));
  expect((await app.inject('/health')).statusCode).toBe(200);
  expect((await app.inject('/ready')).statusCode).toBe(503);
  ready = true;
  expect((await app.inject('/ready')).statusCode).toBe(200);
});

it('paginates buyer history and finds an active order beyond the first 50 orders', async () => {
  const active = await ctx.orders.createOrder(BUYER, { appIds: ['sberbank'], paymentMethod: 'SBP' });
  const archived = { ...active, status: 'completed' as const };
  for (let i = 0; i < 51; i++) await ctx.repos.orders.create({ ...archived, paymentOrderId: `closed-${i}` });
  await ctx.orders.createOrder(OTHER_USER, { appIds: ['tbank'], paymentMethod: 'SBP' });
  const history = async (query: string) => (await app.inject({ url: '/api/orders/history?' + query, headers: authHeader() })).json().data;
  const first = await history('tab=all');
  expect(first.orders).toHaveLength(50);
  expect(first.counts).toMatchObject({ all: 52, active: 1, archive: 51 });
  expect((await history('tab=active')).orders).toMatchObject([{ id: active.id }]);
  const second = await history('tab=all&cursor=' + first.nextCursor);
  expect(second.orders.map((order: { id: number }) => order.id)).toEqual([active.id + 1, active.id]);
  expect(second.nextCursor).toBeNull();
});

describe('auth and subscription gate', () => {
  it('rejects requests without initData', async () => {
    const response = await app.inject({ method: 'GET', url: '/api/catalog/apps' });
    expect(response.statusCode).toBe(401);
    expect(response.json()).toMatchObject({ success: false, error: { code: 'UNAUTHORIZED' } });
  });

  it('rejects forged initData', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/api/catalog/apps',
      headers: { authorization: 'tma user=%7B%7D&auth_date=1&hash=' + 'a'.repeat(64) },
    });
    expect(response.statusCode).toBe(401);
  });

  it('blocks unsubscribed users but still answers /me', async () => {
    ctx.members.set(BUYER.id, { status: 'left' });

    const blocked = await app.inject({ method: 'GET', url: '/api/catalog/apps', headers: authHeader() });
    expect(blocked.statusCode).toBe(403);
    expect(blocked.json().error.code).toBe('NOT_SUBSCRIBED');

    const me = await app.inject({ method: 'GET', url: '/api/me', headers: authHeader() });
    expect(me.json()).toMatchObject({
      success: true,
      data: {
        isSubscribed: false,
        isSubscriptionRequired: true,
        channelUrl: 'https://t.me/test_channel',
        user: { id: BUYER.id },
      },
    });
  });

  it('re-checks subscription on demand', async () => {
    ctx.members.set(BUYER.id, { status: 'left' });
    await app.inject({ method: 'GET', url: '/api/me', headers: authHeader() });
    ctx.members.set(BUYER.id, { status: 'member' });

    const check = await app.inject({ method: 'POST', url: '/api/me/subscription/check', headers: authHeader() });
    expect(check.json().data).toEqual({ isSubscribed: true });
  });

  it('supports the development user without initData', async () => {
    await app.close();
    app = await buildApp(baseDeps({ devUserId: BUYER.id }));
    const response = await app.inject({ method: 'GET', url: '/api/catalog/categories' });
    expect(response.statusCode).toBe(200);
  });

  it('rejects any initData when there is no bot token (TELEGRAM_OFFLINE)', async () => {
    await app.close();
    app = await buildApp(baseDeps({ botToken: initDataSecret(undefined), devUserId: BUYER.id }));

    const signed = await app.inject({ method: 'GET', url: '/api/catalog/categories', headers: authHeader() });
    expect(signed.statusCode).toBe(401);

    const devUser = await app.inject({ method: 'GET', url: '/api/catalog/categories' });
    expect(devUser.statusCode).toBe(200);
  });
});

describe('catalog', () => {
  it('filters apps by category and query', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/api/catalog/apps?category=games&q=mine',
      headers: authHeader(),
    });
    expect(response.json().data.map((item: { id: string }) => item.id)).toEqual(['minecraft']);
  });

  it('returns 404 envelope for unknown apps and maps provider failures', async () => {
    const missing = await app.inject({ method: 'GET', url: '/api/catalog/apps/none', headers: authHeader() });
    expect(missing.statusCode).toBe(404);

    const getApp = vi.spyOn(ctx.catalog, 'getApp');
    const malformed = await app.inject({ method: 'GET', url: '/api/catalog/apps/..%2Fadmin', headers: authHeader() });
    expect(malformed.statusCode).toBe(400);
    expect(getApp).not.toHaveBeenCalled();

    vi.spyOn(ctx.catalog, 'listCategories').mockRejectedValue(new Error('down'));
    const failed = await app.inject({ method: 'GET', url: '/api/catalog/categories', headers: authHeader() });
    expect(failed.statusCode).toBe(502);
    expect(failed.json().error.code).toBe('CATALOG_PROVIDER_ERROR');
  });

  it('lists Platega SBP for app orders', async () => {
    const response = await app.inject({ method: 'GET', url: '/api/payment-methods', headers: authHeader() });
    expect(response.json().data).toEqual([{ method: 'SBP' }]);
  });

  it('rejects new app orders paid by CisPay', async () => {
    for (const paymentMethod of ['CISPAY_SBP', 'CARD']) {
      const response = await app.inject({ method: 'POST', url: '/api/orders', headers: authHeader(),
        payload: { appIds: ['sberbank'], paymentMethod },
      });
      expect(response.statusCode).toBeGreaterThanOrEqual(400);
    }
    expect(await ctx.orders.listOrders(BUYER.id)).toHaveLength(0);
  });
});

describe('digital checkout through HTTP', () => {
  const purchase = { kind: 'card', categoryId: 'pubg_mobile', cardId: 'uc60' };
  const cards = vi.fn().mockResolvedValue([{ card_id: 'uc60', name: '60 UC', price_usd: '1' }]);

  beforeEach(async () => {
    await app.close();
    const cardCategories = vi.fn().mockResolvedValue([
      { category_id: 'category_jp', name: 'Apple Gift Card | JP' },
    ]);
    const shop = new DigitalShop({
      cardCategories, cards, games: vi.fn().mockResolvedValue([
        { appid: 42, name: 'Test game' }, { appid: 43, name: 'Another game' },
      ]), canRefill: vi.fn().mockResolvedValue(true), rubRate: vi.fn().mockResolvedValue(100),
      editions: vi.fn().mockResolvedValue([{ sub_id: 17, name: 'Standard', regions: [{ region: 'KZ', price: '1' }] }]),
    },
      100, 0, ['card', 'topup', 'gift']);
    app = await buildApp(baseDeps({ digital: {
      shop,
      readCodes: vi.fn().mockResolvedValue(['PRIVATE-CODE']),
    } }));
  });

  it('searches Steam gifts by title and rejects invalid search queries', async () => {
    const headers = authHeader();
    const games = await app.inject({ method: 'GET', url: '/api/digital/games?q=TEST%20GAME', headers });
    expect(games.json()).toEqual({ success: true, data: [{ appid: 42, name: 'Test game' }], error: null });
    const empty = await app.inject({ method: 'GET', url: '/api/digital/games?q=%20', headers });
    expect(empty.json()).toEqual({ success: true, data: [], error: null });
    const invalid = await app.inject({ method: 'GET', url: `/api/digital/games?q=${'x'.repeat(121)}`, headers });
    expect(invalid.json()).toMatchObject({ success: false, error: { code: 'VALIDATION_ERROR' } });
  });

  it('rejects new Mini App Stars quotes and CisPay orders before calling the supplier', async () => {
    const headers = authHeader();
    const limits = await app.inject({ method: 'GET', url: '/api/digital/stars/limits', headers });
    expect(limits.statusCode).toBe(404);

    const quote = await app.inject({ method: 'POST', url: '/api/digital/quote', headers,
      payload: { purchase: { kind: 'stars', username: '@receiver', quantity: 50 } },
    });
    expect(quote.json()).toMatchObject({ success: false, error: { code: 'VALIDATION_ERROR' } });
    const order = await app.inject({ method: 'POST', url: '/api/digital/orders', headers,
      payload: { purchase: { kind: 'stars', username: '@receiver', quantity: 50 },
        paymentMethod: 'CISPAY_SBP', expectedTotalKopecks: 10_000 } });
    expect(order.statusCode).toBe(400);
  });

  it('lists a supplier region and quotes the exact category chosen on the storefront', async () => {
    const headers = authHeader();
    const catalog = await app.inject({ method: 'GET', url: '/api/digital', headers });
    expect(catalog.json().data.categories).toContainEqual({
      id: 'category_jp', name: 'Apple Gift Card | JP', section: 'app-store', regionCode: 'JP',
    });
    const quote = await app.inject({
      method: 'POST', url: '/api/digital/quote', headers,
      payload: { purchase: { ...purchase, categoryId: 'category_jp' } },
    });
    expect(quote.json()).toMatchObject({ success: true, data: { name: 'Apple Gift Card | JP · 60 UC', priceKopecks: 10_000 } });
  });

  it('lists only CisPay SBP for digital orders', async () => {
    const response = await app.inject({ method: 'GET', url: '/api/digital/payment-methods', headers: authHeader() });
    expect(response.json()).toMatchObject({ success: true, data: [{ method: 'CISPAY_SBP' }] });
  });

  it.each(['SBP', 'CARD', 'XTR'])('rejects %s for new digital orders', async (paymentMethod) => {
    const response = await app.inject({ method: 'POST', url: '/api/digital/orders', headers: authHeader(),
      payload: { purchase, paymentMethod, expectedTotalKopecks: 10_000 },
    });
    expect(response.json()).toMatchObject({ success: false });
    expect(await ctx.orders.listOrders(BUYER.id)).toHaveLength(0);
  });

  it.each([
    { kind: 'topup', steamLogin: 'buyer', amount: '100.00' },
    { kind: 'gift', appId: 42, subId: 17, region: 'KZ', inviteUrl: 'https://s.team/p/a/b' },
  ])('opens a CisPay invoice for $kind', async (purchase) => {
    const response = await app.inject({ method: 'POST', url: '/api/digital/orders', headers: authHeader(),
      payload: { purchase, paymentMethod: 'CISPAY_SBP', expectedTotalKopecks: 10_000 },
    });
    expect(response.json()).toMatchObject({ success: true, data: {
      paymentMethod: 'CISPAY_SBP', status: 'awaiting_payment', digital: { kind: purchase.kind },
    } });
  });

  it('refuses to create a digital invoice when CisPay is disabled', async () => {
    vi.spyOn(ctx.payments, 'listMethods').mockResolvedValue(['SBP', 'XTR']);
    const headers = authHeader();
    const methods = await app.inject({ method: 'GET', url: '/api/digital/payment-methods', headers });
    expect(methods.json().data).toEqual([]);
    const order = await app.inject({ method: 'POST', url: '/api/digital/orders', headers,
      payload: { purchase, paymentMethod: 'CISPAY_SBP', expectedTotalKopecks: 10_000 },
    });
    expect(order.json().error.code).toBe('PAYMENT_METHOD_UNAVAILABLE');
    expect(await ctx.orders.listOrders(BUYER.id)).toHaveLength(0);
  });

  it('creates a payable order and refuses to expose a code before delivery or to a different buyer', async () => {
    const headers = authHeader();
    const quote = await app.inject({ method: 'POST', url: '/api/digital/quote', headers, payload: { purchase } });
    expect(quote.json()).toMatchObject({ success: true, data: { priceKopecks: 10_000 } });

    const payload = { purchase, paymentMethod: 'CISPAY_SBP', expectedTotalKopecks: 10_000 };
    const created = await app.inject({ method: 'POST', url: '/api/digital/orders', headers, payload });
    expect(created.json()).toMatchObject({ success: true, data: { status: 'awaiting_payment', digital: { kind: 'card' } } });
    const { id } = created.json().data;
    expect((await app.inject({ method: 'POST', url: '/api/digital/orders', headers, payload })).json().data.id).toBe(id);
    expect((await app.inject({ method: 'GET', url: `/api/digital/orders/${id}/codes`, headers })).statusCode).toBe(409);

    const order = await ctx.repos.orders.findById(id);
    if (!order?.paymentId || !order.digitalRequest) throw new Error('Expected a persisted digital invoice');
    const notice = { paymentId: order.paymentId, status: 'PAID', amountKopecks: 10_000, isSandbox: false } as const;
    await ctx.orders.handlePaymentWebhook(order.paymentOrderId, notice, ['SBP']);
    expect((await ctx.repos.orders.findById(id))?.status).toBe('awaiting_payment');
    await ctx.orders.handlePaymentWebhook(order.paymentOrderId, notice, ['CISPAY_SBP']);
    await ctx.orders.handlePaymentWebhook(order.paymentOrderId, notice, ['CISPAY_SBP']);
    const paid = await ctx.repos.orders.findById(id);
    expect(paid).toMatchObject({ status: 'paid', digitalState: 'queued', isSandbox: false });
    expect((await app.inject({ method: 'POST', url: `/api/orders/${id}/confirm-download`, headers })).statusCode).toBe(409);
    const submit = vi.fn().mockResolvedValue({ id: 'ord-42', status: 'completed', cards: [{ code: 'PRIVATE-CODE' }] });
    const worker = new DigitalFulfillment({
      due: async () => {
        const current = await ctx.repos.orders.findById(id);
        const due: DigitalJob[] = [];
        if (current?.status === 'paid' && !current.isSandbox && current.digitalState === 'queued' && current.paidAt) {
          due.push({ id, paymentOrderId: order.paymentOrderId, request: order.digitalRequest!,
            state: 'queued', ref: null, paidAt: current.paidAt });
        }
        return due;
      },
      claim: async () => true,
      save: async (_, result) => Boolean(await ctx.repos.orders.transition(id, ['paid'], {
        status: 'completed', digitalState: result.state, digitalRef: result.ref ?? undefined,
      })),
    }, { submit, status: vi.fn() }, vi.fn(), ctx.clock.now);
    await worker.reconcile();
    await worker.reconcile();
    expect(submit).toHaveBeenCalledTimes(1);
    const denied = await app.inject({ method: 'GET', url: `/api/digital/orders/${id}/codes`, headers: authHeader(OTHER_USER) });
    expect(denied.statusCode).toBe(404);
    const delivered = await app.inject({ method: 'GET', url: `/api/digital/orders/${id}/codes`, headers });
    expect(delivered.headers['cache-control']).toBe('no-store');
    expect(delivered.json().data).toEqual({ codes: ['PRIVATE-CODE'] });
  });

  it('rejects a stale buyer price', async () => {
    const result = await app.inject({ method: 'POST', url: '/api/digital/orders', headers: authHeader(),
      payload: { purchase, paymentMethod: 'CISPAY_SBP', expectedTotalKopecks: 50 } });
    expect(result.json()).toMatchObject({ success: false, error: { code: 'PRICE_CHANGED' } });
  });
});

describe('profile and gate data', () => {
  it('returns channel info and the seller details with /me', async () => {
    const seller = { name: 'iStockApps', email: 'shop@example.com' };
    await app.close();
    app = await buildApp(baseDeps({ seller }));

    const me = await app.inject({ method: 'GET', url: '/api/me', headers: authHeader() });

    expect(me.json().data).toMatchObject({ seller, channel: { title: 'iStockApps', subscriberCount: 42_800 } });
    expect(me.json().data).not.toHaveProperty('termsUrl');
  });
});

describe('order lifecycle through HTTP', () => {
  it('reports when an unpaid invoice expires and lets the buyer cancel it', async () => {
    const created = await app.inject({
      method: 'POST',
      url: '/api/orders',
      headers: authHeader(),
      payload: { appIds: ['sberbank'], paymentMethod: 'SBP' },
    });
    const order = created.json().data;
    const lifetimeMs = Date.parse(order.expiresAt) - Date.parse(order.createdAt);
    expect(lifetimeMs).toBe(15 * 60 * 1000);

    const cancelled = await app.inject({ method: 'POST', url: `/api/orders/${order.id}/cancel`, headers: authHeader() });

    expect(cancelled.json().data).toMatchObject({ status: 'cancelled', expiresAt: null, paymentUrl: null });
  });

  it('hides other buyers orders from cancellation', async () => {
    const created = await app.inject({
      method: 'POST',
      url: '/api/orders',
      headers: authHeader(),
      payload: { appIds: ['sberbank'], paymentMethod: 'SBP' },
    });

    const foreign = await app.inject({
      method: 'POST',
      url: `/api/orders/${created.json().data.id}/cancel`,
      headers: authHeader(OTHER_USER),
    });

    expect(foreign.statusCode).toBe(404);
  });

  it('buys a cart of apps with the bulk discount in one order', async () => {
    const created = await app.inject({
      method: 'POST',
      url: '/api/orders',
      headers: authHeader(),
      payload: { appIds: ['sberbank', 'tbank', 'canva'], paymentMethod: 'SBP', expectedTotalKopecks: 44700 },
    });

    expect(created.statusCode).toBe(200);
    expect(created.json().data).toMatchObject({
      items: [
        { id: 'sberbank', priceKopecks: 34900, discountKopecks: 10000 },
        { id: 'tbank', priceKopecks: 19900, discountKopecks: 10000 },
        { id: 'canva', priceKopecks: 19900, discountKopecks: 10000 },
      ],
      subtotalKopecks: 74700,
      discountKopecks: 30000,
      amountKopecks: 44700,
    });
  });

  it('answers 409 PRICE_CHANGED when the cart total is outdated', async () => {
    const created = await app.inject({
      method: 'POST',
      url: '/api/orders',
      headers: authHeader(),
      payload: { appIds: ['sberbank', 'tbank', 'canva'], paymentMethod: 'SBP', expectedTotalKopecks: 74700 },
    });

    expect(created.statusCode).toBe(409);
    expect(created.json().error.code).toBe('PRICE_CHANGED');
  });

  it('rejects duplicate apps in one order', async () => {
    const created = await app.inject({
      method: 'POST',
      url: '/api/orders',
      headers: authHeader(),
      payload: { appIds: ['sberbank', 'sberbank'], paymentMethod: 'SBP' },
    });

    expect(created.statusCode).toBe(400);
  });
});

describe('purchase flow through HTTP', () => {
  it('buys, pays on the mock page and receives credentials', async () => {
    const created = await app.inject({
      method: 'POST',
      url: '/api/orders',
      headers: authHeader(),
      payload: { appIds: ['sberbank'], paymentMethod: 'SBP' },
    });
    expect(created.statusCode).toBe(200);
    const order = created.json().data;
    expect(order).toMatchObject({ status: 'awaiting_payment', amountKopecks: 34900 });

    const paymentPath = new URL(order.paymentUrl).pathname;
    const pageResponse = await app.inject({ method: 'GET', url: paymentPath });
    expect(pageResponse.body).toContain('Тестовая оплата');
    const payResponse = await app.inject({
      method: 'POST',
      url: `${paymentPath}/paid`,
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      payload: '',
    });
    expect(payResponse.body).toContain('Оплачено');

    const paid = await app.inject({ method: 'GET', url: `/api/orders/${order.id}`, headers: authHeader() });
    expect(paid.json().data).toMatchObject({ status: 'paid', paymentUrl: null });

    const delivery = await app.inject({ method: 'GET', url: `/api/orders/${order.id}/delivery`, headers: authHeader() });
    expect(delivery.headers['cache-control']).toBe('no-store');
    const groupId = delivery.json().data.groups[0].id;
    expect(delivery.json().data.groups[0].apps[0].links.main).toContain('/mock-install/sberbank');

    await app.inject({ method: 'POST', url: `/api/orders/${order.id}/confirm-download`, headers: authHeader() });
    const credentials = await app.inject({
      method: 'POST',
      url: `/api/orders/${order.id}/credentials`,
      headers: authHeader(),
    });
    expect(credentials.headers['cache-control']).toBe('no-store');
    expect(credentials.json().data.groups[0]).toHaveProperty('password');

    const badGroup = await app.inject({
      method: 'POST',
      url: `/api/orders/${order.id}/code`,
      headers: authHeader(),
      payload: { groupId: '../other' },
    });
    expect(badGroup.statusCode).toBe(400);

    const started = await app.inject({
      method: 'POST',
      url: `/api/orders/${order.id}/code`,
      headers: authHeader(),
      payload: { groupId },
    });
    expect(started.json().data).toMatchObject({ status: 'active', code: null });
    const waitId = started.json().data.id;

    let code = started.json().data.code;
    for (let poll = 0; poll < MOCK_CODE_AFTER_POLLS; poll += 1) {
      ctx.clock.advance(CODE_POLL_MIN_INTERVAL_MS);
      const status = await app.inject({ method: 'GET', url: `/api/orders/${order.id}/code/${waitId}`, headers: authHeader() });
      expect(status.headers['cache-control']).toBe('no-store');
      code = status.json().data.code;
    }
    expect(code).toMatch(/^\d{6}$/);
    const afterCode = await app.inject({ method: 'GET', url: `/api/orders/${order.id}`, headers: authHeader() });
    expect(afterCode.json().data.isCodeReceived).toBe(true);

    const done = await app.inject({ method: 'POST', url: `/api/orders/${order.id}/complete`, headers: authHeader() });
    expect(done.json().data.status).toBe('completed');

    const list = await app.inject({ method: 'GET', url: '/api/orders', headers: authHeader() });
    expect(list.json().data).toHaveLength(1);
  });

  it('validates input and hides other users orders', async () => {
    for (const paymentMethod of ['TPAY', 'PROMO', 'CRYPTO']) {
      const invalid = await app.inject({
        method: 'POST',
        url: '/api/orders',
        headers: authHeader(),
        payload: { appIds: ['sberbank'], paymentMethod },
      });
      expect(invalid.statusCode).toBe(400);
      expect(invalid.json().error.code).toBe('VALIDATION_ERROR');
    }

    const order = await ctx.orders.createOrder(BUYER, { appIds: ['sberbank'], paymentMethod: 'SBP' });
    const foreign = await app.inject({
      method: 'POST',
      url: `/api/orders/${order.id}/credentials`,
      headers: authHeader(OTHER_USER),
    });
    expect(foreign.statusCode).toBe(404);

    const badId = await app.inject({ method: 'GET', url: '/api/orders/abc', headers: authHeader() });
    expect(badId.statusCode).toBe(400);
  });

  it('lets the buyer skip the code when Apple did not ask for one', async () => {
    const paid = await createPaidOrder(ctx);
    await ctx.deliveryService.confirmDownload(BUYER.id, paid.id);
    await ctx.deliveryService.getCredentials(BUYER.id, paid.id);

    const locked = await app.inject({ method: 'POST', url: `/api/orders/${paid.id}/complete`, headers: authHeader() });
    expect(locked.statusCode).toBe(409);

    const skipped = await app.inject({ method: 'POST', url: `/api/orders/${paid.id}/skip-code`, headers: authHeader() });
    expect(skipped.json().data).toMatchObject({ status: 'credentials_issued', isCodeReceived: true });

    const done = await app.inject({ method: 'POST', url: `/api/orders/${paid.id}/complete`, headers: authHeader() });
    expect(done.json().data.status).toBe('completed');
  });

  it('no longer accepts support tickets', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/tickets',
      headers: authHeader(),
      payload: { message: 'Код не приходит уже 10 минут' },
    });
    expect(response.statusCode).toBe(404);
  });

  it('answers the mock pay page for unknown payments', async () => {
    const response = await app.inject({ method: 'GET', url: '/dev/mock-pay/unknown' });
    expect(response.body).toContain('Платёж не найден');
  });
});

describe('payments mode and promo codes through HTTP', () => {
  it('tells the Mini App who may pay', async () => {
    const open = await app.inject({ method: 'GET', url: '/api/checkout', headers: authHeader() });
    expect(open.json()).toMatchObject({ success: true, data: { paymentsMode: 'open' } });

    await ctx.checkout.setMode('promo');
    const promo = await app.inject({ method: 'GET', url: '/api/checkout', headers: authHeader() });
    expect(promo.json().data).toEqual({ paymentsMode: 'promo' });
  });

  it('checks a promo code and says how many apps it still covers', async () => {
    await ctx.repos.promoCodes.create({ code: 'IOS-REVIEW', maxApps: 5, createdBy: 111, kind: 'access' });

    const valid = await app.inject({
      method: 'POST',
      url: '/api/promo/check',
      headers: authHeader(),
      payload: { code: ' ios-review ' },
    });
    expect(valid.json()).toMatchObject({ success: true, data: { code: 'IOS-REVIEW', appsLeft: 5, isFree: false } });

    const unknown = await app.inject({
      method: 'POST',
      url: '/api/promo/check',
      headers: authHeader(),
      payload: { code: 'nope' },
    });
    expect(unknown.statusCode).toBe(400);
    expect(unknown.json().error.code).toBe('PROMO_INVALID');
  });

  it('limits promo checks per buyer', async () => {
    const check = () =>
      app.inject({ method: 'POST', url: '/api/promo/check', headers: authHeader(), payload: { code: 'GUESS-1' } });
    for (let attempt = 0; attempt < 10; attempt += 1) await check();

    expect((await check()).statusCode).toBe(429);
  });

  it('opens an invoice by promo code only while payments are open by promo code', async () => {
    await ctx.repos.promoCodes.create({ code: 'IOS-REVIEW', maxApps: 5, createdBy: 111, kind: 'access' });
    await ctx.checkout.setMode('promo');
    const create = (promoCode?: string) =>
      app.inject({
        method: 'POST',
        url: '/api/orders',
        headers: authHeader(),
        payload: { appIds: ['sberbank'], paymentMethod: 'SBP', promoCode },
      });

    const refused = await create();
    expect(refused.statusCode).toBe(403);
    expect(refused.json().error.code).toBe('PAYMENTS_CLOSED');

    const created = await create('ios-review');
    expect(created.statusCode).toBe(200);
    expect(created.json().data.status).toBe('awaiting_payment');
  });

  it('hands out a free order by a free code while payments are open to everyone', async () => {
    await ctx.repos.promoCodes.create({ code: 'GIFT-2026', maxApps: 5, createdBy: 111, kind: 'free' });

    const check = await app.inject({
      method: 'POST',
      url: '/api/promo/check',
      headers: authHeader(),
      payload: { code: 'gift-2026' },
    });
    expect(check.json().data).toEqual({ code: 'GIFT-2026', appsLeft: 5, isFree: true });

    const created = await app.inject({
      method: 'POST',
      url: '/api/orders',
      headers: authHeader(),
      payload: { appIds: ['sberbank'], paymentMethod: 'SBP', promoCode: 'GIFT-2026' },
    });
    expect(created.statusCode).toBe(200);
    expect(created.json().data).toMatchObject({
      status: 'paid',
      paymentMethod: 'PROMO',
      amountKopecks: 0,
      paymentUrl: null,
    });
  });
});

describe('Platega callback', () => {
  const AUTH = { 'x-merchantid': PLATEGA_MERCHANT_ID, 'x-secret': PLATEGA_SECRET };
  // Exactly what Platega sends.
  const CONTENT_TYPE = 'application/json; charset=utf-8';

  /** `apiResponse` is what Platega's status API answers while a callback is checked. */
  async function appWithPlatega(
    apiResponse: () => Response = () => statusResponse('CONFIRMED'),
  ): Promise<{ order: Awaited<ReturnType<typeof ctx.orders.createOrder>> }> {
    const platega = new PlategaProvider({
      apiUrl: 'https://app.platega.io',
      merchantId: PLATEGA_MERCHANT_ID,
      secret: PLATEGA_SECRET,
      fetchFn: vi.fn<typeof fetch>().mockImplementation(async (_url, init) =>
        init?.method === 'POST'
          ? new Response(JSON.stringify({ transactionId: PLATEGA_TRANSACTION_ID, redirect: 'https://pay.platega.io/1' }))
          : apiResponse(),
      ),
    });
    // As in production: the same provider takes callbacks and checks them, and test payments do not count.
    const orders = new OrderService({
      repos: ctx.repos,
      catalog: ctx.catalog,
      payments: platega,
      notifications: ctx.notifications,
      checkout: ctx.checkout,
      logger: silentLogger,
      returnUrl: (created) => `https://t.me/test_bot?start=${created.id}`,
      acceptSandboxPayments: false,
      now: ctx.clock.now,
    });
    const order = await orders.createOrder(BUYER, { appIds: ['sberbank'], paymentMethod: 'SBP' });
    await app.close();
    app = await buildApp(
      baseDeps({ paymentWebhooks: [{ name: 'platega', methods: ['SBP'], provider: platega }], mockPayments: undefined, orders }),
    );
    return { order };
  }

  function statusResponse(status: string): Response {
    const paymentDetails = { amount: 349, currency: 'RUB' };
    return new Response(JSON.stringify({ id: PLATEGA_TRANSACTION_ID, status, paymentDetails }), { status: 200 });
  }

  function callbackBody(paymentOrderId: string, paymentId: string, status = 'CONFIRMED'): string {
    return JSON.stringify({ id: paymentId, amount: 349, currency: 'RUB', status, paymentMethod: 2, payload: paymentOrderId });
  }

  it('accepts an authenticated callback and marks the order paid', async () => {
    const { order } = await appWithPlatega();

    const response = await app.inject({
      method: 'POST',
      url: '/webhooks/platega',
      headers: { ...AUTH, 'content-type': CONTENT_TYPE },
      payload: callbackBody(order.paymentOrderId, order.paymentId as string),
    });

    expect(response.statusCode).toBe(200);
    expect((await ctx.repos.orders.findById(order.id))?.status).toBe('paid');
  });

  it('records a confirmed chargeback even when no paid callback arrived', async () => {
    const { order } = await appWithPlatega(() => statusResponse('CHARGEBACKED'));

    const response = await app.inject({
      method: 'POST',
      url: '/webhooks/platega',
      headers: { ...AUTH, 'content-type': CONTENT_TYPE },
      payload: callbackBody(order.paymentOrderId, order.paymentId as string),
    });

    expect(response.statusCode).toBe(200);
    expect((await ctx.repos.orders.findById(order.id))?.status).toBe('refunded');
    expect(await ctx.repos.orderEvents.has(order.id, 'refunded')).toBe(true);
  });

  it('asks Platega to retry when the API cannot confirm the payment', async () => {
    const { order } = await appWithPlatega(() => new Response('down', { status: 503 }));

    const response = await app.inject({
      method: 'POST',
      url: '/webhooks/platega',
      headers: { ...AUTH, 'content-type': CONTENT_TYPE },
      payload: callbackBody(order.paymentOrderId, order.paymentId as string),
    });

    expect(response.statusCode).toBeGreaterThanOrEqual(500);
    expect((await ctx.repos.orders.findById(order.id))?.status).toBe('awaiting_payment');
  });

  it('rejects callbacks with a wrong secret', async () => {
    const { order } = await appWithPlatega();
    const response = await app.inject({
      method: 'POST',
      url: '/webhooks/platega',
      headers: { ...AUTH, 'x-secret': 'wrong', 'content-type': CONTENT_TYPE },
      payload: callbackBody(order.paymentOrderId, order.paymentId as string),
    });

    expect(response.statusCode).toBe(401);
    expect((await ctx.repos.orders.findById(order.id))?.status).toBe('awaiting_payment');
  });

  it('keeps a paid order when a refund callback is not confirmed by the API', async () => {
    const { order } = await appWithPlatega();
    const post = (status: string) =>
      app.inject({
        method: 'POST',
        url: '/webhooks/platega',
        headers: { ...AUTH, 'content-type': CONTENT_TYPE },
        payload: callbackBody(order.paymentOrderId, order.paymentId as string, status),
      });

    await post('CONFIRMED');
    const response = await post('CHARGEBACKED');

    expect(response.statusCode).toBe(200);
    expect((await ctx.repos.orders.findById(order.id))?.status).toBe('paid');
  });

  it('answers 400 to an authentic callback it cannot read', async () => {
    await appWithPlatega();
    const response = await app.inject({
      method: 'POST',
      url: '/webhooks/platega',
      headers: { ...AUTH, 'content-type': CONTENT_TYPE },
      payload: '{"id":1}',
    });

    expect(response.statusCode).toBe(400);
  });

  it('acknowledges events it has no use for, so Platega stops retrying them', async () => {
    const { order } = await appWithPlatega();
    const response = await app.inject({
      method: 'POST',
      url: '/webhooks/platega',
      headers: { ...AUTH, 'content-type': CONTENT_TYPE },
      payload: callbackBody('', 'subscription-id', 'SUBSCRIPTION_ACTIVATED'),
    });

    expect(response.statusCode).toBe(200);
    expect((await ctx.repos.orders.findById(order.id))?.status).toBe('awaiting_payment');
  });

  it('has no CISPAY route any more', async () => {
    await appWithPlatega();
    const response = await app.inject({
      method: 'POST',
      url: '/webhooks/cispay',
      headers: { 'content-type': 'application/json' },
      payload: '{}',
    });
    expect(response.statusCode).toBe(404);
  });

  it('does not expose the mock payment page with a real provider', async () => {
    await appWithPlatega();
    const response = await app.inject({ method: 'GET', url: '/dev/mock-pay/x' });
    expect(response.statusCode).toBe(404);
  });
});

describe('CisPay callback alongside Platega', () => {
  const CISPAY_SHOP_ID = '0192a4b8-0000-7000-8000-0000000000c1';
  const CISPAY_KEY = 'cis_sec_test_key';
  const CISPAY_PAYMENT_ID = '0192a4b8-0000-7000-8000-0000000000aa';
  const CONTENT_TYPE = 'application/json; charset=utf-8';
  const paymentUrl = 'https://pay.cispay.app/p/1';
  const purchase = { kind: 'card', categoryId: 'pubg_mobile', cardId: 'uc60' };

  async function appWithBoth(status: { status: string; is_sandbox?: boolean } = { status: 'PAID' }, legacyCard = false) {
    let invoiceOrderId = '';
    const cispayFetch = vi.fn<typeof fetch>().mockImplementation(async (url, init) => {
      if (init?.method === 'POST') {
        invoiceOrderId = (JSON.parse(String(init.body)) as { order_id: string }).order_id;
        return new Response(JSON.stringify({ id: CISPAY_PAYMENT_ID, payment_url: paymentUrl }), { status: 201 });
      }
      if (String(url).includes('/store/capabilities')) {
        return new Response(JSON.stringify({ is_active: true, payment_methods: [{ payment_method: 'SBP', is_active: true }] }));
      }
      const state = { id: CISPAY_PAYMENT_ID, order_id: invoiceOrderId, currency: 'RUB', amount: 34900, is_sandbox: false };
      return new Response(JSON.stringify({ ...state, ...status }));
    });
    const platega = new PlategaProvider({
      apiUrl: 'https://app.platega.io',
      merchantId: PLATEGA_MERCHANT_ID,
      secret: PLATEGA_SECRET,
      fetchFn: vi.fn<typeof fetch>().mockRejectedValue(new Error('Platega must not be called')),
    });
    const cispay = new CispayProvider({ apiUrl: 'https://api.cispay.app', shopId: CISPAY_SHOP_ID, apiKey: CISPAY_KEY, fetchFn: cispayFetch });
    const routes: PaymentRoute[] = [
      { name: 'platega', methods: ['SBP'], provider: platega },
      { name: 'cispay', methods: ['CISPAY_SBP', 'CARD'], provider: cispay },
    ];
    const orders = new OrderService({
      repos: ctx.repos,
      catalog: ctx.catalog,
      payments: new PaymentRouter(routes, silentLogger),
      notifications: ctx.notifications,
      checkout: ctx.checkout,
      logger: silentLogger,
      returnUrl: (order) => `https://t.me/test_bot?start=${order.id}`,
      acceptSandboxPayments: false,
      now: ctx.clock.now,
    });
    const shop = new DigitalShop({
      cardCategories: vi.fn().mockResolvedValue([{ category_id: 'pubg_mobile', name: 'PUBG Mobile' }]),
      cards: vi.fn().mockResolvedValue([{ card_id: 'uc60', name: '60 UC', price_usd: '3.49' }]),
      games: vi.fn(), editions: vi.fn(), canRefill: vi.fn(), rubRate: vi.fn(),
    }, 100, 0);
    await app.close();
    app = await buildApp(baseDeps({ paymentWebhooks: routes, mockPayments: undefined, orders,
      digital: { shop, readCodes: vi.fn() },
    }));
    if (legacyCard) {
      await ctx.repos.users.upsert(BUYER);
      invoiceOrderId = 'legacy-card-invoice';
      const order = await ctx.repos.orders.create({
        paymentOrderId: invoiceOrderId, userId: BUYER.id, paymentMethod: 'CARD', status: 'awaiting_payment',
        items: [{ appId: 'sberbank', appName: 'СберБанк Онлайн', appIconUrl: '', priceKopecks: 34900, discountKopecks: 0 }],
        amountKopecks: 34900, subtotalKopecks: 34900, discountKopecks: 0,
      });
      return { order: await ctx.repos.orders.update(order.id, { paymentId: CISPAY_PAYMENT_ID, paymentUrl }), cispayFetch };
    }
    const created = await app.inject({ method: 'POST', url: '/api/digital/orders', headers: authHeader(),
      payload: { purchase, paymentMethod: 'CISPAY_SBP', expectedTotalKopecks: 34900 },
    });
    expect(created.statusCode).toBe(200);
    const order = await ctx.repos.orders.findById(created.json().data.id);
    if (!order) throw new Error('Expected a persisted digital invoice');
    return { order, cispayFetch };
  }

  function signedCallback(paymentOrderId: string, status = 'PAID', key = CISPAY_KEY, method = 'SBP') {
    const payload = JSON.stringify({ id: CISPAY_PAYMENT_ID, order_id: paymentOrderId, payment_method: method, status, amount: 34900, currency: 'RUB', is_sandbox: false });
    return { payload, headers: { 'content-type': CONTENT_TYPE, 'x-signature': createHmac('sha256', key).update(payload).digest('hex') } };
  }

  it('opens a digital SBP invoice at CisPay and lists only Platega in the app cart', async () => {
    const { order, cispayFetch } = await appWithBoth();
    expect(order).toMatchObject({ paymentMethod: 'CISPAY_SBP', paymentId: CISPAY_PAYMENT_ID, paymentUrl });
    const invoice = cispayFetch.mock.calls.find(([, init]) => init?.method === 'POST');
    expect(JSON.parse(String(invoice?.[1]?.body))).toMatchObject({ payment_method: 'SBP', amount: 34900 });
    cispayFetch.mockClear();
    const response = await app.inject({ method: 'GET', url: '/api/payment-methods', headers: authHeader() });
    expect(response.json().data).toEqual([{ method: 'SBP' }]);
    expect(cispayFetch).not.toHaveBeenCalled();
  });

  it('marks a digital SBP order paid once on signed callbacks confirmed by the status API', async () => {
    const { order } = await appWithBoth();
    const response = await app.inject({ method: 'POST', url: '/webhooks/cispay', ...signedCallback(order.paymentOrderId) });

    expect(response.statusCode).toBe(200);
    expect(await ctx.repos.orders.findById(order.id)).toMatchObject({ status: 'paid', digitalState: 'queued' });
    const notifications = ctx.sender.sent.length;
    await app.inject({ method: 'POST', url: '/webhooks/cispay', ...signedCallback(order.paymentOrderId) });
    expect(ctx.sender.sent).toHaveLength(notifications);
  });

  it('still settles a legacy card invoice at CisPay', async () => {
    const { order } = await appWithBoth(undefined, true);
    const response = await app.inject({ method: 'POST', url: '/webhooks/cispay', ...signedCallback(order.paymentOrderId, 'PAID', CISPAY_KEY, 'CARD') });
    expect(response.statusCode).toBe(200);
    expect(await ctx.repos.orders.findById(order.id)).toMatchObject({ status: 'paid', paymentMethod: 'CARD' });
  });

  it('rejects a callback with a wrong signature', async () => {
    const { order } = await appWithBoth();
    const response = await app.inject({ method: 'POST', url: '/webhooks/cispay', ...signedCallback(order.paymentOrderId, 'PAID', 'wrong') });

    expect(response.statusCode).toBe(401);
    expect((await ctx.repos.orders.findById(order.id))?.status).toBe('awaiting_payment');
  });

  it('does not count a sandbox SBP payment', async () => {
    const { order } = await appWithBoth({ status: 'PAID', is_sandbox: true });
    const response = await app.inject({ method: 'POST', url: '/webhooks/cispay', ...signedCallback(order.paymentOrderId) });

    expect(response.statusCode).toBe(200);
    expect((await ctx.repos.orders.findById(order.id))?.status).toBe('awaiting_payment');
  });

  it('answers 200 to a subscription event and changes nothing', async () => {
    const { order } = await appWithBoth();
    const payload = JSON.stringify({ event: 'subscription.activated', object: 'subscription', id: 'sub-1' });
    const response = await app.inject({
      method: 'POST',
      url: '/webhooks/cispay',
      payload,
      headers: { 'content-type': CONTENT_TYPE, 'x-signature': createHmac('sha256', CISPAY_KEY).update(payload).digest('hex') },
    });

    expect(response.statusCode).toBe(200);
    expect((await ctx.repos.orders.findById(order.id))?.status).toBe('awaiting_payment');
  });

  it('does not let a Platega callback touch a CisPay SBP order', async () => {
    const { order } = await appWithBoth();
    const response = await app.inject({
      method: 'POST',
      url: '/webhooks/platega',
      headers: { 'x-merchantid': PLATEGA_MERCHANT_ID, 'x-secret': PLATEGA_SECRET, 'content-type': CONTENT_TYPE },
      payload: JSON.stringify({ id: CISPAY_PAYMENT_ID, status: 'CONFIRMED', payload: order.paymentOrderId }),
    });

    expect(response.statusCode).toBe(200);
    expect((await ctx.repos.orders.findById(order.id))?.status).toBe('awaiting_payment');
  });
});

describe('channel subscription turned off', () => {
  beforeEach(async () => {
    await app.close();
    const fetchMember = vi.fn().mockRejectedValue(new Error('the bot is not in the channel'));
    const subscription = new SubscriptionService({
      channel: '@test_channel',
      isRequired: false,
      fetchMember,
      logger: silentLogger,
    });
    app = await buildApp(baseDeps({ subscription }));
  });

  it('opens the shop to a user who is not subscribed', async () => {
    const headers = authHeader({ ...BUYER, id: 999 });

    const me = await app.inject({ method: 'GET', url: '/api/me', headers });
    const catalog = await app.inject({ method: 'GET', url: '/api/catalog/categories', headers });

    expect(me.json().data.isSubscribed).toBe(true);
    expect(me.json().data.isSubscriptionRequired).toBe(false);
    expect(catalog.statusCode).toBe(200);
  });
});

describe('misc', () => {
  it('serves health and security headers', async () => {
    const response = await app.inject({ method: 'GET', url: '/health' });
    expect(response.json().data).toEqual({ status: 'ok' });
    expect(response.headers['x-content-type-options']).toBe('nosniff');
  });

  it('turns unexpected errors into INTERNAL_ERROR without leaking details', async () => {
    vi.spyOn(ctx.repos.users, 'upsert').mockRejectedValue(new Error('db password=secret'));
    const response = await app.inject({ method: 'GET', url: '/api/me', headers: authHeader() });
    expect(response.statusCode).toBe(500);
    expect(response.body).not.toContain('secret');
  });

  it('rate limits order creation per buyer, not per IP', async () => {
    const create = (user = BUYER) =>
      app.inject({
        method: 'POST',
        url: '/api/orders',
        headers: authHeader(user),
        payload: { appIds: ['sberbank'], paymentMethod: 'SBP' },
      });
    const statuses: number[] = [];
    for (let attempt = 0; attempt < 11; attempt += 1) statuses.push((await create()).statusCode);

    expect(statuses.slice(0, 10).every((status) => status === 200)).toBe(true);
    expect(statuses.at(-1)).toBe(429);
    expect((await create(OTHER_USER)).statusCode).toBe(200);
  });

  it('rate limits code requests', async () => {
    const statuses: number[] = [];
    for (let attempt = 0; attempt < 8; attempt += 1) {
      const response = await app.inject({ method: 'POST', url: '/api/orders/999/code', headers: authHeader() });
      statuses.push(response.statusCode);
    }
    expect(statuses.at(-1)).toBe(429);
  });
});

describe('Mini App pages', () => {
  it('serves the Mini App with a content security policy that still lets Telegram frame it', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'miniapp-'));
    writeFileSync(join(dir, 'index.html'), '<!doctype html><title>iStockApps</title>');
    const withMiniapp = await buildApp(baseDeps({ miniappDir: dir }));
    try {
      const response = await withMiniapp.inject({ method: 'GET', url: '/' });

      expect(response.statusCode).toBe(200);
      const csp = String(response.headers['content-security-policy']);
      expect(csp).toContain("script-src 'self' https://telegram.org");
      expect(csp).toContain("object-src 'none'");
      expect(csp).not.toContain('frame-ancestors');
    } finally {
      await withMiniapp.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('does not put the page policy on API responses', async () => {
    const response = await app.inject({ method: 'GET', url: '/health' });

    expect(response.headers['content-security-policy']).toBeUndefined();
  });
});
