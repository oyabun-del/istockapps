import { describe, expect, it, vi } from 'vitest';
import { silentLogger } from '../lib/logger.js';
import { BUYER, createTestContext } from '../test/fixtures.js';
import { NotificationService } from './notification-service.js';
import { OrderService } from './order-service.js';
import { matchesStarsCheckout, starsForKopecks } from './stars-payment.js';

describe('Telegram Stars checkout', () => {
  const invoice = { userId: 7, amountStars: 101, paymentMethod: 'XTR', paymentOrderId: 'invoice' };
  it('rounds the retail total up to whole Stars using the configured value', () => {
    expect(starsForKopecks(10_001, 100)).toBe(101);
  });

  it('requires the exact invoice, buyer, currency and Stars total', () => {
    const payment = { userId: 7, amount: 101, currency: 'XTR', payload: 'invoice' };
    expect(matchesStarsCheckout(invoice, payment)).toBe(true);
    expect(matchesStarsCheckout(invoice, { ...payment, userId: 8 })).toBe(false);
    expect(matchesStarsCheckout(invoice, { ...payment, amount: 102 })).toBe(false);
    expect(matchesStarsCheckout(invoice, { ...payment, currency: 'RUB' })).toBe(false);
    expect(matchesStarsCheckout(invoice, { ...payment, payload: 'other' })).toBe(false);
  });
});

function setup() {
  const ctx = createTestContext();
  const send = vi.fn().mockResolvedValue(undefined);
  const refund = vi.fn().mockResolvedValue(undefined);
  const createInvoice = vi.fn(async (_order: unknown, payload: string) => payload.includes(':') ? 'https://t.me/$retry' : 'https://t.me/$test');
  const orders = new OrderService({
    ...ctx,
    notifications: new NotificationService({
      sender: ctx.sender, adminIds: [], webAppUrl: 'https://app.example', logger: silentLogger, instruction: { send },
    }),
    logger: silentLogger, now: ctx.clock.now, returnUrl: () => 'https://app.example',
    acceptSandboxPayments: false,
    stars: { kopecksPerStar: 100, createInvoice, refund },
  });
  return { ctx, orders, send, refund };
}

it('offers Platega SBP and Stars together and creates the requested invoice type', async () => {
  const { ctx, orders } = setup();
  await expect(orders.listPaymentMethods()).resolves.toEqual(['SBP', 'XTR']);
  const sbp = await orders.createOrder(BUYER, { appIds: ['sberbank'], paymentMethod: 'SBP' });
  const stars = await orders.createOrder(BUYER, { appIds: ['sberbank'], paymentMethod: 'XTR' });
  expect(sbp.paymentUrl).toContain('/dev/mock-pay/');
  expect(sbp.amountStars).toBeUndefined();
  expect(stars.paymentUrl).toBe('https://t.me/$test');
  vi.spyOn(ctx.payments, 'listMethods').mockRejectedValue(new Error('Platega unavailable'));
  await expect(orders.listPaymentMethods()).resolves.toEqual(['XTR']);
});

it('reserves one checkout and sends one video when the verified charge arrives twice', async () => {
  const { ctx, orders, send } = setup();
  const order = await orders.createOrder(BUYER, { appIds: ['sberbank'], paymentMethod: 'XTR' });
  expect(order.paymentUrl).toBe('https://t.me/$test');
  const payment = { userId: BUYER.id, amount: order.amountStars!, currency: 'XTR', payload: order.paymentOrderId };
  await expect(orders.approveStarsCheckout(payment, 'first')).resolves.toBe(true);
  await expect(orders.approveStarsCheckout(payment, 'second')).resolves.toBe(false);
  await expect(orders.getOrder(BUYER.id, order.id)).resolves.toMatchObject({ status: 'awaiting_payment' });
  await orders.receiveStarsPayment({ ...payment, amount: payment.amount - 1 }, 'wrong', false);
  expect(send).not.toHaveBeenCalled();
  await Promise.all([
    orders.receiveStarsPayment(payment, 'charge', false),
    orders.receiveStarsPayment(payment, 'charge', false),
  ]);
  expect(send).toHaveBeenCalledExactlyOnceWith(BUYER.id);
  await expect(orders.getOrder(BUYER.id, order.id)).resolves.toMatchObject({ status: 'paid', paymentId: 'charge' });
  const stats = await ctx.repos.stats.summary({ from: null, to: new Date(ctx.clock.now().getTime() + 1) });
  expect(stats).toMatchObject({ revenueKopecks: 0, revenueStars: payment.amount, starsOrders: 1 });
});

it('replaces a reserved invoice and accounts for late charges from either attempt', async () => {
  const { ctx, orders, send } = setup();
  const cart = { appIds: ['sberbank'], paymentMethod: 'XTR' as const };
  const order = await orders.createOrder(BUYER, cart);
  const old = { userId: BUYER.id, amount: order.amountStars!, currency: 'XTR', payload: order.paymentOrderId };
  expect(await orders.approveStarsCheckout(old, 'lost')).toBe(true);
  expect(await orders.createOrder(BUYER, cart)).toMatchObject({ id: order.id, paymentUrl: 'https://t.me/$retry' });
  const fresh = { ...old, payload: old.payload + ':1' };
  expect(await orders.approveStarsCheckout(old, 'lost')).toBe(false);
  expect(await orders.approveStarsCheckout(fresh, 'new')).toBe(true);
  await orders.receiveStarsPayment(old, 'late-charge', false);
  await orders.receiveStarsPayment(fresh, 'another-charge', false);
  await orders.receiveStarsPayment(fresh, 'another-charge', false);
  expect(send).toHaveBeenCalledTimes(1);
  expect(ctx.repos.orderEvents.events.filter((event) => event.type === 'additional_stars_charge'))
    .toMatchObject([{ data: { chargeId: 'another-charge' } }]);
});

it('settles and refunds a legacy digital Stars invoice without sending an installation video', async () => {
  const { ctx, orders, send, refund } = setup();
  await ctx.repos.users.upsert(BUYER);
  const order = await ctx.repos.orders.create({
    paymentOrderId: 'legacy-digital-stars', userId: BUYER.id, paymentMethod: 'XTR', status: 'awaiting_payment',
    digitalRequest: { kind: 'stars', username: '@receiver', quantity: 50 }, digitalState: 'queued',
    items: [{ appId: 'digital-test', appName: '50 Stars', appIconUrl: '', priceKopecks: 10_000, discountKopecks: 0 }],
    subtotalKopecks: 10_000, amountKopecks: 10_000, amountStars: 100, discountKopecks: 0,
  });
  const payment = { userId: BUYER.id, amount: 100, currency: 'XTR', payload: order.paymentOrderId };
  await orders.receiveStarsPayment(payment, 'charge', false);
  await expect(ctx.repos.orders.findById(order.id)).resolves.toMatchObject({ status: 'paid', digitalState: 'queued' });
  await expect(orders.refundStarsOrder(order.id)).resolves.toBe(false);
  await ctx.repos.orders.update(order.id, { digitalState: 'review' });
  await expect(orders.refundStarsOrder(order.id)).resolves.toBe(true);
  await expect(orders.refundStarsOrder(order.id)).resolves.toBe(true);
  expect(refund).toHaveBeenCalledExactlyOnceWith(BUYER.id, 'charge');
  expect(send).not.toHaveBeenCalled();
  await expect(ctx.repos.orders.findById(order.id)).resolves.toMatchObject({ status: 'refunded' });
});
