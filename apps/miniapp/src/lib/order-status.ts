import type { ActivePaymentMethod, OrderDto, OrderStatus, PaymentMethod } from '@istock/shared';
import type { IconName } from './icons';

export type Tone = 'info' | 'success' | 'warning' | 'danger' | 'neutral';

export const ORDER_STATUS_META: Record<OrderStatus, { label: string; tone: Tone; icon: IconName }> = {
  awaiting_payment: { label: 'Ожидает оплаты', tone: 'warning', icon: 'schedule' },
  paid: { label: 'Оплачен', tone: 'info', icon: 'check_circle' },
  download_confirmed: { label: 'Скачано', tone: 'info', icon: 'download_done' },
  credentials_issued: { label: 'Активация', tone: 'info', icon: 'key' },
  completed: { label: 'Активировано', tone: 'success', icon: 'verified' },
  failed: { label: 'Оплата не прошла', tone: 'danger', icon: 'error' },
  expired: { label: 'Счёт истёк', tone: 'neutral', icon: 'timer_off' },
  cancelled: { label: 'Отменён', tone: 'neutral', icon: 'cancel' },
  refunded: { label: 'Возврат', tone: 'neutral', icon: 'undo' },
};

export function orderStatusMeta(order: OrderDto) {
  const meta = ORDER_STATUS_META[order.status];
  if (!order.digital) return meta;
  if (order.digital.needsReview && (order.status === 'paid' || order.status === 'completed')) {
    return { ...ORDER_STATUS_META.paid, label: 'На проверке' };
  }
  if (order.status === 'paid') return { ...meta, label: 'Готовим заказ' };
  if (order.status !== 'completed') return meta;
  const labels = {
    card: 'Карта выдана', topup: 'Баланс пополнен', gift: 'Подарок отправлен', stars: 'Stars зачислены',
  };
  return { ...meta, label: labels[order.digital.kind] };
}

type PaymentMethodMeta = { label: string; payLabel: string; icon: IconName; iconClass: string };

export const PAYMENT_METHOD_META: Record<PaymentMethod, PaymentMethodMeta> = {
  SBP: { label: 'СБП', payLabel: 'Оплатить через СБП', icon: 'qr_code_2', iconClass: 'text-secondary' },
  CISPAY_SBP: { label: 'СБП через CisPay', payLabel: 'Оплатить через СБП', icon: 'qr_code_2', iconClass: 'text-secondary' },
  CARD: { label: 'Карта РФ', payLabel: 'Оплатить картой', icon: 'credit_card', iconClass: 'text-primary' },
  CRYPTO: { label: 'USDT', payLabel: 'Оплатить в USDT', icon: 'currency_bitcoin', iconClass: 'text-success' },
  PROMO: { label: 'Промокод', payLabel: 'Получить бесплатно', icon: 'sell', iconClass: 'text-success' },
  XTR: { label: 'Telegram Stars', payLabel: 'Оплатить Stars', icon: 'credit_card', iconClass: 'text-primary' },
};

/** The payment service whose page takes each method's payment. */
export const PAYMENT_PROCESSORS: Record<ActivePaymentMethod | 'CARD' | 'CISPAY_SBP', string> = {
  SBP: 'Platega', CISPAY_SBP: 'CisPay', CARD: 'CisPay', XTR: 'Telegram',
};

/** Paid for by a free promo code: there is no amount worth showing. */
export function isFreeOrder(order: { paymentMethod: PaymentMethod }): boolean {
  return order.paymentMethod === 'PROMO';
}
