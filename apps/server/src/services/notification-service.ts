import { formatRub } from '@istock/shared';
import type { Order, User } from '../domain/models.js';
import { describeApps } from '../domain/order-items.js';
import { getErrorMessage } from '../lib/app-error.js';
import { escapeHtml } from '../lib/html.js';
import type { Logger } from '../lib/logger.js';
import { activationMessage, freePurchaseMessage, purchaseMessage } from './admin-messages.js';

export interface MessageButton {
  text: string;
  /** Opens the Mini App at this URL. */
  webAppUrl?: string;
  url?: string;
}

/** Thin port over the Telegram Bot API (implemented with grammY). */
export interface MessageSender {
  send(chatId: number, html: string, button?: MessageButton): Promise<void>;
}

export interface AdminNotifyOptions {
  /** The admin who caused the event already knows about it. */
  exceptId?: number;
  button?: MessageButton;
}

export interface NotificationServiceDeps {
  sender: MessageSender;
  adminIds: readonly number[];
  webAppUrl: string;
  logger: Logger;
  instruction?: { send(chatId: number): Promise<void> };
}

export class NotificationService {
  constructor(private readonly deps: NotificationServiceDeps) {}

  async purchaseCompleted(order: Order, user: User | null, isSandbox: boolean): Promise<void> {
    const { html, button } = purchaseMessage(order, user, isSandbox);
    await this.notifyAdmins(html, { button });
  }

  async freePurchaseCompleted(order: Order, user: User | null, promoCode: string): Promise<void> {
    const { html, button } = freePurchaseMessage(order, user, promoCode);
    await this.notifyAdmins(html, { button });
  }

  /** The buyer pressed «Приложение работает». */
  async activationCompleted(order: Order, user: User | null): Promise<void> {
    const { html, button } = activationMessage(order, user);
    await this.notifyAdmins(html, { button });
  }

  async orderRefunded(order: Order): Promise<void> {
    await this.notifyAdmins(
      `↩️ <b>Возврат</b>\nЗаказ <b>#${order.id}</b>: ${escapeHtml(describeApps(order))}, ${order.amountStars === undefined ? formatRub(order.amountKopecks) : `${order.amountStars} ⭐`}`,
    );
  }

  async paymentAmountMismatch(order: Order, receivedKopecks: number): Promise<void> {
    await this.notifyAdmins(
      `⚠️ <b>Сумма оплаты не совпала</b>\nЗаказ <b>#${order.id}</b>: ожидали ${formatRub(order.amountKopecks)}, ` +
        `пришло ${formatRub(receivedKopecks)}. Заказ не выдан, проверьте вручную.`,
    );
  }

  async paymentNeedsReview(order: Order): Promise<void> {
    await this.notifyAdmins(
      `⚠️ <b>Платёж на проверке</b>\nЗаказ <b>#${order.id}</b>: ${escapeHtml(describeApps(order))}, ` +
        `${formatRub(order.amountKopecks)}. Платёжный сервис удержал деньги или вернул их часть. ` +
        'Статус заказа не изменился, проверьте платёж в кабинете.',
    );
  }

  async notifyBuyerPaid(order: Order): Promise<void> {
    try {
      await this.deps.sender.send(
        order.userId,
        `${order.paymentMethod === 'PROMO' ? '🎁 Промокод применён' : '✅ Оплата получена'}: ` +
          `<b>${escapeHtml(describeApps(order))}</b>\n` +
            (order.digitalRequest
              ? 'Заказ выдаётся автоматически. Следите за статусом на странице заказа.'
              : order.items.length > 1
            ? 'Откройте заказ, чтобы скачать приложения и активировать их.'
            : 'Откройте заказ, чтобы скачать приложение и активировать его.'),
        { text: `Открыть заказ #${order.id}`, webAppUrl: `${this.deps.webAppUrl}#/orders/${order.id}` },
      );
    } catch (error: unknown) {
      // The buyer may have blocked the bot; the order page still works.
      this.deps.logger.warn({ orderId: order.id, err: getErrorMessage(error) }, 'Failed to notify buyer');
    }
    if (!order.digitalRequest) {
      await this.deps.instruction?.send(order.userId).catch(() => {
        this.deps.logger.warn({ orderId: order.id }, 'Failed to send installation video');
      });
    }
  }

  /**
   * Sends to every admin (but `exceptId`); one failing admin never blocks the others.
   * Returns how many admins got the message.
   */
  async notifyAdmins(html: string, { exceptId, button }: AdminNotifyOptions = {}): Promise<number> {
    const adminIds = this.deps.adminIds.filter((id) => id !== exceptId);
    const results = await Promise.allSettled(adminIds.map((id) => this.deps.sender.send(id, html, button)));
    results.forEach((result, index) => {
      if (result.status === 'rejected') {
        this.deps.logger.error(
          { adminId: adminIds[index], err: getErrorMessage(result.reason) },
          'Failed to notify admin (has the admin pressed /start in the bot?)',
        );
      }
    });
    return results.filter((result) => result.status === 'fulfilled').length;
  }
}
