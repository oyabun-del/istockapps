import { randomUUID } from 'node:crypto';
import type { PrismaClient, WataStarsOrder } from '@prisma/client';
import { AppError } from '../lib/app-error.js';
import type { Logger } from '../lib/logger.js';
import { WataError, type ReviewAction, type WataPurchase, type WataStars } from '../providers/wata-stars.js';

const MINUTE = 60_000;
const terminal = ['Success', 'Refunded', 'Fail'];
export type StarsSelection = Pick<WataPurchase, 'username' | 'count'>;

export class WataStore {
  private nextRead = 0;
  constructor(
    private readonly rows: PrismaClient['wataStarsOrder'],
    private readonly api: Pick<WataStars, 'quote' | 'create' | 'decide' | 'status'>,
    private readonly authorize: () => Promise<unknown>,
    private readonly notify: (message: string) => Promise<unknown>,
    private readonly publicUrl: string,
    private readonly logger: Logger,
  ) {}

  async quote(input: StarsSelection) {
    await this.authorize();
    try {
      return await this.api.quote(input.username, input.count);
    } catch (error) {
      if (error instanceof AppError) throw error;
      if (error instanceof WataError && error.code === 'STR_1002') {
        throw new AppError('VALIDATION_ERROR', 'WATA не нашла этого пользователя Telegram. Проверьте имя.');
      }
      throw new AppError('CATALOG_PROVIDER_ERROR', 'Не удалось получить цену WATA. Попробуйте позже.');
    }
  }

  async owned(id: string, ownerHash: string) {
    const row = await this.rows.findFirst({ where: { id, ownerHash } });
    if (!row) throw new AppError('NOT_FOUND', 'Заказ недоступен. Откройте его в браузере, где оформляли покупку.');
    return row;
  }

  recent(ownerHash: string) {
    return this.rows.findMany({ where: { ownerHash }, orderBy: { createdAt: 'desc' }, take: 10 });
  }

  async open(ownerHash: string, input: StarsSelection & { checkoutId: string; amountKopecks: number }) {
    const where = { ownerHash_checkoutId: { ownerHash, checkoutId: input.checkoutId } };
    const prior = await this.rows.findUnique({ where });
    if (prior) return this.sameCheckout(prior, input);
    const order = { ...input, id: randomUUID() };
    if (await this.quote(order) !== order.amountKopecks) {
      throw new AppError('PRICE_CHANGED', 'Цена изменилась. Проверьте новую сумму перед оплатой.');
    }
    // Commit the merchant order ID before the remote side effect. Only the winning insert may POST.
    const inserted = await this.rows.createMany({ skipDuplicates: true, data: {
      ...order, ownerHash, state: 'Creating', nextSyncAt: new Date(Date.now() + 2 * MINUTE),
    } });
    if (!inserted.count) return this.sameCheckout(await this.rows.findUniqueOrThrow({ where }), input);
    try {
      const returnUrl = new URL('/stars/orders/' + order.id, this.publicUrl).href;
      const paymentUrl = await this.api.create(order, returnUrl);
      await this.rows.updateMany({ where: { id: order.id, state: 'Creating' }, data: {
        paymentUrl, state: 'Pending', nextSyncAt: new Date(Date.now() + MINUTE),
      } });
      // A webhook may already have advanced the order while create was in flight.
      await this.rows.updateMany({ where: { id: order.id, paymentUrl: null }, data: { paymentUrl } });
    } catch (error) {
      const refused = error instanceof WataError && error.status === 400 &&
        ['STR_1001', 'STR_1002', 'STR_1003', 'ORD_1003', 'ORD_1005', 'PL_1001'].includes(error.code);
      if (refused) {
        await this.rows.updateMany({ where: { id: order.id, state: 'Creating' },
          data: { state: 'Fail', nextSyncAt: null, adminIssue: 'wata_create_refused' } });
      } else {
        this.logger.warn({ orderId: order.id }, 'WATA Stars creation requires reconciliation');
        const changed = await this.rows.updateMany({ where: { id: order.id, state: 'Creating' },
          data: { state: 'Uncertain', adminIssue: 'wata_create_uncertain' } });
        if (changed.count) await this.notify(`WATA · ${order.id}\nСоздание счёта требует сверки с кабинетом.`);
      }
    }
    return this.owned(order.id, ownerHash);
  }

  private sameCheckout(row: WataStarsOrder, input: StarsSelection & { amountKopecks: number }) {
    if (row.count !== input.count || row.username !== input.username ||
      row.amountKopecks !== input.amountKopecks) throw new AppError('INVALID_STATE', 'Этот номер уже занят другим заказом.');
    return row;
  }

  // The acquiring webhook reports the transaction. Only the Stars order API can confirm delivery.
  async wake(id: string) {
    await this.rows.updateMany({ where: { id, state: { not: 'Refunded' } }, data: { nextSyncAt: new Date(0) } });
  }

  async review(id: string, action: ReviewAction) {
    const claimed = await this.rows.updateMany({ where: { id, state: 'Review', OR: [
      { reviewAction: null }, { reviewAction: action },
    ] }, data: { reviewAction: action } });
    if (!claimed.count) throw new AppError('INVALID_STATE', 'Заказ недоступен для этого решения.');
    try {
      await this.api.decide(id, action);
    } finally {
      await this.wake(id);
    }
  }

  async reconcile() {
    if (Date.now() < this.nextRead) return;
    const row = await this.rows.findFirst({ where: { nextSyncAt: { lte: new Date() } },
      orderBy: [{ nextSyncAt: 'asc' }, { id: 'asc' }] });
    if (!row) return;
    this.nextRead = Date.now() + 31_000;
    const stale = Date.now() - row.createdAt.getTime() > 24 * 60 * MINUTE;
    const nextSyncAt = new Date(Date.now() + (stale ? 60 : 1) * MINUTE);
    // Move this row behind other due work even if its provider request fails.
    const claim = await this.rows.updateMany({ where: { id: row.id, nextSyncAt: row.nextSyncAt },
      data: { nextSyncAt } });
    if (!claim.count) return;
    try {
      const state = await this.api.status(row);
      if ((terminal.includes(row.state) && state !== 'Refunded' && state !== row.state) ||
        (row.state === 'Paid' && ['Pending', 'Review'].includes(state)) ||
        (row.state === 'Review' && state === 'Pending')) return;
      const result = await this.rows.updateMany({ where: { id: row.id, state: row.state }, data: {
        state, adminIssue: state === 'Fail' ? 'wata_failed' : null, ...(terminal.includes(state) && { nextSyncAt: null }),
      } });
      if (result.count && state === 'Review' && row.state !== state) {
        await this.notify(`WATA · ${row.id}\n@${row.username} · ${row.count} Stars · ${row.amountKopecks / 100} ₽\nПосле проверки: /wata confirm ${row.id} или /wata reject ${row.id}`);
      }
      if (result.count && state === 'Fail' && row.state !== state) {
        await this.notify(`WATA · ${row.id}\nОшибка исполнения. Проверьте зачисление и расчёты в кабинете WATA.`);
      }
    } catch (error) {
      if (error instanceof WataError && error.status === 429) {
        this.nextRead = Math.max(this.nextRead, Date.now() + error.retryAfterMs);
      }
      this.logger.warn({ orderId: row.id, err: error instanceof WataError ? error.message : 'unavailable' },
        'WATA Stars status check failed');
      if (row.state === 'Pending' || row.state === 'Paid' || row.state === 'Review') {
        await this.rows.updateMany({ where: { id: row.id, state: row.state, nextSyncAt },
          data: { adminIssue: 'wata_unavailable' } });
      }
    }
  }

  reviews() {
    return this.rows.findMany({ where: { state: 'Review' }, orderBy: { createdAt: 'asc' }, take: 15 });
  }
}
