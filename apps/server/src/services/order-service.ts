import { randomUUID } from 'node:crypto';
import {
  calculateCartPricing,
  DIGITAL_PAYMENT_METHOD,
  exceedsOrderLimit,
  formatRub,
  MAX_ORDER_TOTAL_KOPECKS,
  ORDER_STATUSES, isTerminalStatus, isPaidStatus, type OrderHistoryTab, type OrderHistoryCounts,
  type ActivePaymentMethod,
  type AppDto,
  type CartPricing,
  type CreateOrderInput,
  type DigitalPurchaseInput,
  type PaymentMethod,
} from '@istock/shared';
import type { NewOrder, Order, PromoCode, User } from '../domain/models.js';
import { describeApps } from '../domain/order-items.js';
import { allowedSourcesFor, invoiceTtlMs, MAX_INVOICE_TTL_MS } from '../domain/order-transitions.js';
import { promoHoldSince } from '../domain/promo.js';
import { AppError, getErrorMessage } from '../lib/app-error.js';
import { KeyedLock } from '../lib/keyed-lock.js';
import type { Logger } from '../lib/logger.js';
import type { CatalogProvider } from '../providers/catalog/catalog-provider.js';
import type { PaymentGateway, PaymentState, PaymentStatus } from '../providers/payment/payment-provider.js';
import type { Repositories } from '../repositories/repositories.js';
import { promoLimitError, type CheckoutGate } from './checkout-gate.js';
import { FreeOrderCheckout } from './free-order.js';
import type { NotificationService } from './notification-service.js';
import { findBuyer, getOwnedOrder } from './order-access.js';
import { recordOrderEvent } from './order-events.js';
import { matchesStarsCheckout, parseStarsPayload, starsInvoicePayload, starsForKopecks, type StarsCheckout, type StarsGateway } from './stars-payment.js';

/** Fallback polling of the payment provider when the webhook is late. */
export const PAYMENT_SYNC_INTERVAL_MS = 15_000;
/**
 * A cancelled or expired order is still polled this long after creation: the buyer may pay the
 * invoice until the provider closes it, and that payment must not depend on the webhook alone.
 */
export const LATE_PAYMENT_WINDOW_MS = MAX_INVOICE_TTL_MS + 30 * 60 * 1000;
/** Orders checked by one background reconciliation pass. */
const RECONCILE_BATCH_LIMIT = 100;
const ORDER_LIST_LIMIT = 50;
/** Statuses a payment can still move to "paid"; their invoices are worth polling. */
const PAYABLE_STATUSES = allowedSourcesFor('paid');

export interface PaymentUpdate {
  paymentId: string;
  status: PaymentStatus;
  amountKopecks: number;
  isSandbox: boolean;
}

/** Verified webhook payload; with a null amount both the amount and the status come from the payment API. */
export type PaymentNotice = Omit<PaymentUpdate, 'amountKopecks'> & { amountKopecks: number | null };

export interface OrderServiceDeps {
  repos: Repositories;
  catalog: CatalogProvider;
  priceApps?: (apps: AppDto[]) => Promise<AppDto[]>;
  payments: PaymentGateway;
  notifications: NotificationService;
  /** Payments mode and promo codes: who may open a new invoice. */
  checkout: Pick<CheckoutGate, 'authorize'>;
  logger: Logger;
  /** Where the provider sends the buyer after paying (deep link back into the Mini App). */
  returnUrl: (order: Order) => string;
  /** Test payments unlock delivery only when this is true (only with the mock provider). */
  acceptSandboxPayments: boolean;
  stars?: StarsGateway;
  now?: () => Date;
}

/** CisPay takes at most 512 characters; Platega documents no limit. */
const PAYMENT_DESCRIPTION_MAX = 512;

/** "СберБанк Онлайн, Т-Банк, заказ #12"; long app lists are cut so the order number always fits. */
function paymentDescription(order: Order): string {
  const suffix = `, заказ #${order.id}`;
  const apps = describeApps(order);
  const room = PAYMENT_DESCRIPTION_MAX - suffix.length;
  return `${apps.length > room ? `${apps.slice(0, room - 1)}…` : apps}${suffix}`;
}

function buildNewOrder(
  user: User,
  apps: readonly AppDto[],
  pricing: CartPricing,
  method: ActivePaymentMethod,
): NewOrder {
  return {
    paymentOrderId: randomUUID(),
    userId: user.id,
    items: apps.map((app, index) => ({
      appId: app.id,
      appName: app.name,
      appIconUrl: app.iconUrl,
      priceKopecks: app.priceKopecks,
      discountKopecks: pricing.items[index]?.discountKopecks ?? 0,
    })),
    subtotalKopecks: pricing.subtotalKopecks,
    discountKopecks: pricing.discountKopecks,
    amountKopecks: pricing.totalKopecks,
    paymentMethod: method,
    status: 'awaiting_payment',
  };
}

export class OrderService {
  private readonly now: () => Date;
  /** Two checkouts of one buyer at once must not both miss the pending order and open two invoices. */
  private readonly checkoutLocks = new KeyedLock<number>();
  /** Webhooks and polling of one order are applied one at a time (one-shot alerts check, then write). */
  private readonly paymentLocks = new KeyedLock<number>();
  private readonly freeOrders: FreeOrderCheckout;

  constructor(private readonly deps: OrderServiceDeps) {
    this.now = deps.now ?? (() => new Date());
    this.freeOrders = new FreeOrderCheckout({
      repos: deps.repos,
      notifications: deps.notifications,
      logger: deps.logger,
      now: this.now,
    });
  }

  /** Available methods in storefront order. Real SBP can coexist with Stars. */
  async listPaymentMethods(): Promise<ActivePaymentMethod[]> {
    const stars = this.deps.stars;
    if (stars && this.deps.acceptSandboxPayments) return ['XTR'];
    try {
      const methods: ActivePaymentMethod[] = await this.isRubleMethodAvailable('SBP') ? ['SBP'] : [];
      if (stars) methods.push('XTR');
      return methods;
    } catch (error) {
      if (!stars) throw error;
      return ['XTR'];
    }
  }

  async listDigitalPaymentMethods(): Promise<(typeof DIGITAL_PAYMENT_METHOD)[]> {
    return await this.isRubleMethodAvailable(DIGITAL_PAYMENT_METHOD) ? [DIGITAL_PAYMENT_METHOD] : [];
  }

  private async isRubleMethodAvailable(method: 'SBP' | typeof DIGITAL_PAYMENT_METHOD): Promise<boolean> {
    try {
      return (await this.deps.payments.listMethods([method])).includes(method);
    } catch (error: unknown) {
      this.deps.logger.error({ method, err: getErrorMessage(error) }, 'Failed to load payment methods');
      throw new AppError('PAYMENT_PROVIDER_ERROR', 'Платёжный сервис временно недоступен', { cause: error });
    }
  }

  /** One order and one payment for all apps of the cart; the bulk discount is applied here. */
  async createOrder(user: User, input: CreateOrderInput): Promise<Order> {
    const { repos } = this.deps;
    // First: with payments closed even a reusable invoice is not handed out again.
    const promo = await this.deps.checkout.authorize(input.promoCode);
    const products = await this.loadApps(input.appIds);
    const apps = this.deps.priceApps ? await this.deps.priceApps(products) : products;
    const pricing = calculateCartPricing(apps.map((app) => app.priceKopecks));
    if (input.expectedTotalKopecks !== undefined && input.expectedTotalKopecks !== pricing.totalKopecks) {
      throw new AppError('PRICE_CHANGED', 'Цены обновились. Проверьте корзину и оплатите ещё раз.');
    }
    if (exceedsOrderLimit(pricing.totalKopecks)) {
      throw new AppError(
        'ORDER_AMOUNT_TOO_LARGE',
        `Максимальная сумма заказа — ${formatRub(MAX_ORDER_TOTAL_KOPECKS)}. Уберите часть приложений из корзины.`,
      );
    }

    if (promo?.kind === 'free') {
      // Nothing to pay: the payment service is not asked, so its outage does not stop a free order.
      await repos.users.upsert(user);
      const order = buildNewOrder(user, apps, pricing, input.paymentMethod);
      return this.checkoutLocks.run(user.id, () => this.freeOrders.handOut(user, order, promo));
    }

    const methods = await this.listPaymentMethods();
    if (!methods.includes(input.paymentMethod)) {
      throw new AppError('PAYMENT_METHOD_UNAVAILABLE', 'Этот способ оплаты сейчас недоступен');
    }
    await repos.users.upsert(user);

    return this.checkoutLocks.run(user.id, async () => {
      // A fresh unpaid order for the same apps is reused instead of creating a new invoice.
      const reuseAfter = new Date(this.now().getTime() - invoiceTtlMs(input.paymentMethod));
      const pending = await repos.orders.findPendingForApps(user.id, input.appIds, reuseAfter);
      const isSamePromo = pending?.promoCodeId === (promo?.id ?? null);
      const reusable = isSamePromo
        ? await this.reusablePendingOrder(pending, input.paymentMethod, pricing.totalKopecks)
        : null;
      if (reusable) return reusable;

      const order = await this.insertOrder(this.withStars(buildNewOrder(user, apps, pricing, input.paymentMethod)), promo);
      await repos.orderEvents.add(order.id, 'created', {
        method: input.paymentMethod,
        apps: order.items.length,
        ...(promo ? { promo: promo.code } : {}),
      });
      return this.openPayment(order, user);
    });
  }

  /** One payable digital product and one invoice. A supplier order can only start after payment. */
  async createDigitalOrder(
    user: User, purchase: DigitalPurchaseInput, item: NewOrder['items'][number],
    method: typeof DIGITAL_PAYMENT_METHOD, expectedTotalKopecks: number,
  ): Promise<Order> {
    await this.deps.checkout.authorize(undefined);
    const total = item.priceKopecks;
    if (total !== expectedTotalKopecks) {
      throw new AppError('PRICE_CHANGED', 'Цена обновилась. Проверьте сумму перед оплатой.');
    }
    if (!Number.isSafeInteger(total) || total <= 0 || exceedsOrderLimit(total)) {
      throw new AppError('ORDER_AMOUNT_TOO_LARGE', 'Эту сумму нельзя оплатить в одном заказе.');
    }
    if (method !== DIGITAL_PAYMENT_METHOD || !(await this.listDigitalPaymentMethods()).includes(method)) {
      throw new AppError('PAYMENT_METHOD_UNAVAILABLE', 'Этот способ оплаты недоступен для заказа.');
    }
    const { repos } = this.deps;
    await repos.users.upsert(user);
    return this.checkoutLocks.run(user.id, async () => {
      const reuseAfter = new Date(this.now().getTime() - invoiceTtlMs(method));
      const pending = await repos.orders.findPendingForApps(user.id, [item.appId], reuseAfter);
      if (pending?.digitalRequest) {
        const reusable = await this.reusablePendingOrder(pending, method, total);
        if (reusable) return reusable;
      }
      const order = await repos.orders.create({
        paymentOrderId: randomUUID(), userId: user.id, items: [item],
        digitalRequest: purchase, digitalState: 'queued',
        subtotalKopecks: total, amountKopecks: total, discountKopecks: 0,
        paymentMethod: method, status: 'awaiting_payment',
      });
      await this.recordEvent(order.id, 'created', { method, digitalKind: purchase.kind });
      return this.openPayment(order, user);
    });
  }

  /** An order through a promo code is created only while the code still covers its apps. */
  private async insertOrder(order: NewOrder, promo: PromoCode | null): Promise<Order> {
    const { orders } = this.deps.repos;
    if (!promo) return orders.create(order);
    const holdSince = promoHoldSince(this.now());
    const created = await orders.createWithinPromo({ ...order, promoCodeId: promo.id }, promo.maxApps, holdSince);
    if (created) return created;
    // The limit is checked here, under the lock, so concurrent checkouts with one code never overrun it.
    const used = await orders.countPromoApps(promo.id, holdSince);
    throw promoLimitError(Math.max(0, promo.maxApps - used));
  }

  private async openPayment(order: Order, user: User): Promise<Order> {
    const { repos } = this.deps;
    try {
      if (order.paymentMethod === 'XTR' && this.deps.stars) {
        return await repos.orders.update(order.id, { paymentUrl: await this.deps.stars.createInvoice(order, order.paymentOrderId) });
      }
      const returnUrl = this.deps.returnUrl(order);
      const payment = await this.deps.payments.createPayment({
        orderId: order.paymentOrderId,
        amountKopecks: order.amountKopecks,
        method: order.paymentMethod,
        customerId: String(user.id),
        description: paymentDescription(order),
        successUrl: returnUrl,
        failUrl: returnUrl,
      });
      return await repos.orders.update(order.id, { paymentId: payment.paymentId, paymentUrl: payment.paymentUrl });
    } catch (error: unknown) {
      this.deps.logger.error({ orderId: order.id, err: getErrorMessage(error) }, 'Failed to create payment');
      await repos.orders.transition(order.id, ['awaiting_payment'], { status: 'failed' });
      await repos.orderEvents.add(order.id, 'payment_create_failed');
      throw new AppError('PAYMENT_PROVIDER_ERROR', 'Не удалось создать платёж. Попробуйте ещё раз.', {
        cause: error,
      });
    }
  }

  /** Same order as the ids; any missing app fails the whole order. */
  private async loadApps(appIds: readonly string[]): Promise<AppDto[]> {
    let apps: Array<AppDto | null>;
    try {
      apps = await Promise.all(appIds.map((appId) => this.deps.catalog.getApp(appId)));
    } catch (error: unknown) {
      this.deps.logger.error({ appIds, err: getErrorMessage(error) }, 'Catalog lookup failed');
      throw new AppError('CATALOG_PROVIDER_ERROR', 'Каталог временно недоступен', { cause: error });
    }
    const found = apps.filter((app): app is AppDto => app !== null);
    if (found.length !== appIds.length) {
      throw new AppError('NOT_FOUND', 'Одно из приложений больше не продаётся. Обновите корзину.');
    }
    return found;
  }

  /** Reuses a fresh unpaid invoice only if the provider still considers it payable. */
  private async reusablePendingOrder(
    pending: Order | null,
    method: ActivePaymentMethod | typeof DIGITAL_PAYMENT_METHOD,
    totalKopecks: number,
  ): Promise<Order | null> {
    if (!pending || pending.paymentMethod !== method || pending.amountKopecks !== totalKopecks) return null;
    if (method === 'XTR') {
      if (!this.deps.stars || pending.amountStars !== this.withStars(pending).amountStars) return null;
      return this.refreshStarsInvoice(pending);
    }
    try {
      const synced = await this.syncPayment(pending);
      return synced.status === 'awaiting_payment' ? synced : null;
    } catch (error: unknown) {
      this.deps.logger.warn({ orderId: pending.id, err: getErrorMessage(error) }, 'Pending order check failed');
      return null;
    }
  }

  async resumeStarsInvoice(userId: number, orderId: number): Promise<Order> {
    return this.checkoutLocks.run(userId, async () => {
      const order = await getOwnedOrder(this.deps.repos.orders, userId, orderId);
      if (order.paymentMethod !== 'XTR') throw new AppError('INVALID_STATE', 'Нужен счёт в Telegram Stars.');
      if (order.status !== 'awaiting_payment' || this.starsInvoiceExpired(order)) return this.getOrder(userId, orderId);
      return this.refreshStarsInvoice(order);
    });
  }

  private async refreshStarsInvoice(order: Order): Promise<Order> {
    if (!order.starsCheckoutId) return order;
    if (!this.deps.stars) throw new AppError('PAYMENT_METHOD_UNAVAILABLE', 'Оплата в Stars временно недоступна.');
    const version = order.starsInvoiceVersion ?? 0;
    const payload = starsInvoicePayload(order.paymentOrderId, version + 1);
    let url: string;
    try {
      url = await this.deps.stars.createInvoice(order, payload);
    } catch (cause) {
      throw new AppError('PAYMENT_PROVIDER_ERROR', 'Не удалось обновить счёт. Попробуйте ещё раз.', { cause });
    }
    return await this.deps.repos.orders.replaceStarsInvoice(order.id, version, url)
      ?? await getOwnedOrder(this.deps.repos.orders, order.userId, order.id);
  }

  async listOrders(userId: number): Promise<Order[]> {
    return this.deps.repos.orders.listByUser(userId, ORDER_LIST_LIMIT);
  }

  async orderHistory(userId: number, tab: OrderHistoryTab, cursor?: number) {
    const statuses = ORDER_STATUSES.filter((status) => tab === 'all' || isTerminalStatus(status) === (tab === 'archive'));
    const { page, totals } = await this.deps.repos.orders.historyPage(userId, statuses, cursor, ORDER_LIST_LIMIT + 1);
    const counts: OrderHistoryCounts = { all: 0, active: 0, archive: 0, purchased: 0, activated: 0 };
    for (const { status, count } of totals) {
      counts.all += count;
      counts[isTerminalStatus(status) ? 'archive' : 'active'] += count;
      if (isPaidStatus(status)) counts.purchased += count;
      if (status === 'completed') counts.activated += count;
    }
    const orders = page.slice(0, ORDER_LIST_LIMIT);
    return { orders, counts, nextCursor: page.length > ORDER_LIST_LIMIT ? orders.at(-1)!.id : null };
  }

  /** Background safety net for missed webhooks, including invoices paid after the buyer cancelled. */
  async reconcilePayments(): Promise<void> {
    const createdAfter = new Date(this.now().getTime() - LATE_PAYMENT_WINDOW_MS);
    const orders = await this.deps.repos.orders.listForPaymentSync(PAYABLE_STATUSES, createdAfter, this.now(), RECONCILE_BATCH_LIMIT);
    for (const order of orders) {
      try {
        await this.syncPayment(order);
      } catch (error: unknown) {
        await this.deps.repos.orders.update(order.id, { nextPaymentSyncAt: this.nextSyncAt() });
        this.deps.logger.warn({ orderId: order.id, err: getErrorMessage(error) }, 'Payment reconciliation failed');
      }
    }
  }

  /** Returns the order; for unpaid orders also polls the provider in case the webhook was missed. */
  async getOrder(userId: number, orderId: number): Promise<Order> {
    const order = await getOwnedOrder(this.deps.repos.orders, userId, orderId);
    if (order.paymentMethod === 'XTR' && order.status === 'awaiting_payment' && this.starsInvoiceExpired(order)) {
      return await this.deps.repos.orders.transition(order.id, ['awaiting_payment'], { status: 'expired' })
        ?? await getOwnedOrder(this.deps.repos.orders, userId, orderId);
    }
    if (!this.shouldSyncPayment(order)) return order;

    try {
      return await this.syncPayment(order);
    } catch (error: unknown) {
      this.deps.logger.warn({ orderId, err: getErrorMessage(error) }, 'Payment status sync failed');
      return order;
    }
  }

  /** Buyer gives up on an unpaid order. The invoice is not cancelled at the provider: it just expires there. */
  async cancelOrder(userId: number, orderId: number): Promise<Order> {
    const order = await getOwnedOrder(this.deps.repos.orders, userId, orderId);
    if (order.status === 'cancelled') return order;

    const cancelled = await this.deps.repos.orders.transition(order.id, allowedSourcesFor('cancelled'), {
      status: 'cancelled',
    });
    if (!cancelled) throw new AppError('INVALID_STATE', 'Этот заказ уже нельзя отменить');
    await this.recordEvent(order.id, 'cancelled');
    return cancelled;
  }

  /**
   * Applies a verified payment webhook. Safe to call repeatedly with the same payload.
   * `sourceMethods`: the methods of the provider that sent it; it may only touch orders paid through it.
   * Left out only by callers that are not a provider's callback (the mock payment page).
   */
  async handlePaymentWebhook(
    paymentOrderId: string,
    notice: PaymentNotice,
    sourceMethods?: readonly PaymentMethod[],
  ): Promise<void> {
    const order = await this.deps.repos.orders.findByPaymentOrderId(paymentOrderId);
    if (!order) {
      this.deps.logger.warn({ paymentOrderId }, 'Webhook for unknown order ignored');
      return;
    }
    if (order.paymentMethod === 'XTR') return;
    if (sourceMethods && !sourceMethods.includes(order.paymentMethod)) {
      this.deps.logger.warn({ orderId: order.id, method: order.paymentMethod }, 'Webhook from another provider ignored');
      return;
    }
    if (order.paymentId && order.paymentId !== notice.paymentId) {
      this.deps.logger.warn({ orderId: order.id }, 'Webhook payment id mismatch ignored');
      return;
    }
    const update = await this.resolveAmount(order, notice);
    if (!update) return;
    // Payment creation may have timed out on our side while the provider created it: bind it now.
    const bound = order.paymentId || update.status === 'REFUNDED'
      ? order
      : await this.deps.repos.orders.update(order.id, { paymentId: update.paymentId });
    await this.paymentLocks.run(order.id, () => this.applyPaymentUpdate(bound, update));
  }

  /**
   * A webhook without an amount only says that something changed: the status API has the final word.
   * null: the API reports the payment for another order, so it must not touch this one.
   */
  private async resolveAmount(order: Order, notice: PaymentNotice): Promise<PaymentUpdate | null> {
    if (notice.amountKopecks !== null) return { ...notice, amountKopecks: notice.amountKopecks };
    const state = await this.deps.payments.getPayment(notice.paymentId, order.paymentMethod);
    if (this.isOtherOrdersPayment(order, state)) return null;
    return {
      paymentId: notice.paymentId,
      status: state.status,
      amountKopecks: state.amountKopecks,
      isSandbox: state.isSandbox,
    };
  }

  /**
   * The API names the order a payment was opened for. One payment must never settle two orders, which
   * matters most when a callback binds a payment to an order that has none yet.
   */
  private isOtherOrdersPayment(order: Order, state: PaymentState): boolean {
    // The status API may leave the payload out: then the payment id binding is all there is to check.
    if (!state.orderId || state.orderId === order.paymentOrderId) return false;
    this.deps.logger.error(
      { orderId: order.id, paymentId: state.paymentId, reportedFor: state.orderId },
      'Payment belongs to another order: ignored',
    );
    return true;
  }

  private shouldSyncPayment(order: Order): boolean {
    if (order.paymentMethod === 'XTR') return false;
    if (!order.paymentId || !PAYABLE_STATUSES.includes(order.status)) return false;
    const nowMs = this.now().getTime();
    // A closed invoice is polled only while the provider may still accept a payment for it.
    if (order.status !== 'awaiting_payment' && nowMs - order.createdAt.getTime() > LATE_PAYMENT_WINDOW_MS) return false;
    return !order.nextPaymentSyncAt || order.nextPaymentSyncAt.getTime() <= nowMs;
  }

  private nextSyncAt(): Date {
    return new Date(this.now().getTime() + PAYMENT_SYNC_INTERVAL_MS);
  }

  private async syncPayment(order: Order): Promise<Order> {
    const paymentId = order.paymentId as string;
    const state = await this.deps.payments.getPayment(paymentId, order.paymentMethod);
    if (!this.isOtherOrdersPayment(order, state)) {
      await this.paymentLocks.run(order.id, () => this.applyPaymentUpdate(order, {
        paymentId, status: state.status, amountKopecks: state.amountKopecks, isSandbox: state.isSandbox,
      }));
    }
    // Throttle only after the update applied, so a failed one is retried on the next read.
    return this.deps.repos.orders.update(order.id, { paymentSyncedAt: this.now(), nextPaymentSyncAt: this.nextSyncAt() });
  }

  /** Shared by webhooks and polling, so both paths enforce the same rules. */
  private async applyPaymentUpdate(order: Order, update: PaymentUpdate): Promise<void> {
    const { repos, notifications } = this.deps;

    if (update.isSandbox && !this.deps.acceptSandboxPayments) {
      this.deps.logger.warn({ orderId: order.id, status: update.status }, 'Sandbox payment ignored');
      return;
    }

    switch (update.status) {
      case 'PENDING':
        return;
      case 'PAID': {
        // The invoice is ours, so a buyer cannot pay less on purpose. More comes back when the provider
        // charges its fee to the buyer (Platega reports the amount paid, fee included): that is still paid.
        if (update.amountKopecks < order.amountKopecks) {
          this.deps.logger.error(
            { orderId: order.id, expected: order.amountKopecks, received: update.amountKopecks },
            'Paid amount mismatch',
          );
          // Polling and webhook retries repeat this; alert the admins once.
          if (await repos.orderEvents.has(order.id, 'amount_mismatch')) return;
          await repos.orderEvents.add(order.id, 'amount_mismatch', { received: update.amountKopecks });
          await notifications.paymentAmountMismatch(order, update.amountKopecks);
          return;
        }
        if (update.amountKopecks > order.amountKopecks) {
          this.deps.logger.info(
            { orderId: order.id, expected: order.amountKopecks, received: update.amountKopecks },
            'Paid with the provider fee on top',
          );
        }
        const paid = await repos.orders.transition(order.id, allowedSourcesFor('paid'), {
          status: 'paid',
          paidAt: this.now(),
          isSandbox: update.isSandbox,
        });
        if (!paid) return; // already processed
        // The transition is committed and a retry would skip it, so nothing below may throw.
        await this.notifyPaid(paid);
        return;
      }
      case 'FAILED':
      case 'EXPIRED': {
        const status = this.closedStatus(order, update.status);
        const changed = await repos.orders.transition(order.id, allowedSourcesFor(status), { status });
        if (changed) await this.recordEvent(order.id, status);
        return;
      }
      case 'REFUNDED': {
        await this.recordRefund(order, update.paymentId, order.isSandbox || update.isSandbox);
        return;
      }
      case 'NEEDS_REVIEW': {
        this.deps.logger.warn({ orderId: order.id }, 'Payment needs review');
        // Polling and repeated callbacks bring this again; alert the admins once.
        if (await repos.orderEvents.has(order.id, 'payment_review')) return;
        await repos.orderEvents.add(order.id, 'payment_review');
        await notifications.paymentNeedsReview(order);
        return;
      }
    }
  }

  get starsRate(): number | undefined {
    return this.deps.stars?.kopecksPerStar;
  }

  private withStars<T extends NewOrder>(order: T): T {
    return order.paymentMethod === 'XTR' && this.starsRate
      ? { ...order, amountStars: starsForKopecks(order.amountKopecks, this.starsRate) }
      : order;
  }

  private starsInvoiceExpired(order: Order): boolean {
    return this.now().getTime() >= order.createdAt.getTime() + invoiceTtlMs('XTR');
  }

  private async findStarsOrder(payment: StarsCheckout): Promise<Order | null> {
    const invoice = parseStarsPayload(payment.payload);
    return invoice ? this.deps.repos.orders.findByPaymentOrderId(invoice.orderId) : null;
  }

  async approveStarsCheckout(payment: StarsCheckout, checkoutId: string): Promise<boolean> {
    const orders = this.deps.repos.orders;
    const order = await this.findStarsOrder(payment);
    const version = order?.starsInvoiceVersion ?? 0;
    return Boolean(this.deps.stars && order?.status === 'awaiting_payment' && !this.starsInvoiceExpired(order)
      && payment.payload === starsInvoicePayload(order.paymentOrderId, version)
      && matchesStarsCheckout(order, payment) && await orders.reserveStarsCheckout(order.id, checkoutId, version));
  }

  async receiveStarsPayment(payment: StarsCheckout, chargeId: string, sandbox: boolean): Promise<void> {
    const orders = this.deps.repos.orders;
    const order = await this.findStarsOrder(payment);
    if (!order || !matchesStarsCheckout(order, payment) || !chargeId) {
      this.deps.logger.error({ orderId: order?.id }, 'Unmatched Telegram Stars payment');
      return;
    }
    if (order.paymentId === chargeId) return;
    const paid = await orders.transition(order.id, allowedSourcesFor('paid'), {
      status: 'paid', paidAt: this.now(), paymentId: chargeId, isSandbox: sandbox,
    });
    if (paid) await this.notifyPaid(paid);
    else {
      const current = await orders.findById(order.id);
      if (current?.paymentId && current.paymentId !== chargeId) {
        const recorded = await this.deps.repos.orderEvents.addOnce(order.id, 'additional_stars_charge',
          `stars-charge:${chargeId}`, { chargeId, amount: payment.amount, payload: payment.payload, sandbox });
        if (recorded) await this.deps.notifications.notifyAdmins(
          `Дополнительная оплата ${payment.amount} ⭐ по заказу #${order.id}. Проверьте списание и оформите возврат.`,
        );
      }
    }
  }

  async refundStarsOrder(id: number): Promise<boolean> {
    const order = await this.deps.repos.orders.findById(id);
    if (!order || order.paymentMethod !== 'XTR' || !order.paymentId || !this.deps.stars) return false;
    if (order.status === 'refunded') return true;
    // A provider purchase with an unknown result must be reconciled before returning the payment.
    if (order.status !== 'paid' || order.digitalState !== 'review') return false;
    await this.deps.stars.refund(order.userId, order.paymentId);
    await this.recordRefund(order, order.paymentId, order.isSandbox);
    return true;
  }

  async receiveStarsRefund(payment: StarsCheckout, chargeId: string, sandbox = false): Promise<void> {
    const order = await this.findStarsOrder(payment);
    if (order && chargeId && matchesStarsCheckout(order, payment)) {
      await this.recordRefund(order, chargeId, sandbox || order.isSandbox);
    }
  }

  private async recordRefund(order: Order, paymentId: string, sandbox: boolean): Promise<void> {
    const refunded = await this.deps.repos.orders.refund(order.id, paymentId, sandbox, this.now());
    if (refunded) await this.deps.notifications.orderRefunded(refunded);
  }

  private async notifyPaid(order: Order): Promise<void> {
    const { repos, logger, notifications } = this.deps;
    await this.recordEvent(order.id, 'paid', { sandbox: order.isSandbox });
    const buyer = await findBuyer(repos.users, logger, order.userId);
    await notifications.purchaseCompleted(order, buyer, order.isSandbox);
    await notifications.notifyBuyerPaid(order);
  }

  /**
   * The provider reports a rejected and an expired payment the same way. An invoice past its
   * lifetime just was not paid, and the buyer should not read that the bank rejected it.
   */
  private closedStatus(order: Order, status: 'FAILED' | 'EXPIRED'): 'failed' | 'expired' {
    if (status === 'EXPIRED') return 'expired';
    const isPastLifetime = this.now().getTime() - order.createdAt.getTime() >= invoiceTtlMs(order.paymentMethod);
    return isPastLifetime ? 'expired' : 'failed';
  }

  private recordEvent(orderId: number, type: string, data?: Record<string, unknown>): Promise<void> {
    return recordOrderEvent(this.deps.repos.orderEvents, this.deps.logger, orderId, type, data);
  }
}
