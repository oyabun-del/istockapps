import type { Order } from '../domain/models.js';

export interface StarsCheckout {
  userId: number;
  amount: number;
  currency: string;
  payload: string;
}

export interface StarsGateway {
  kopecksPerStar: number;
  createInvoice(order: Order, payload: string): Promise<string>;
  refund(userId: number, chargeId: string): Promise<void>;
}

export function starsForKopecks(kopecks: number, kopecksPerStar: number): number {
  return Math.ceil(kopecks / kopecksPerStar);
}

export function starsInvoicePayload(orderId: string, version: number): string {
  return version === 0 ? orderId : `${orderId}:${version}`;
}

export function parseStarsPayload(payload: string) {
  const match = /^([^:]+)(?::([1-9]\d*))?$/.exec(payload);
  if (!match?.[1]) return null;
  const version = Number(match[2] ?? 0);
  return Number.isSafeInteger(version) ? { orderId: match[1], version } : null;
}

export function matchesStarsCheckout(
  order: Pick<Order, 'userId' | 'paymentOrderId' | 'amountStars'> & { paymentMethod: string; starsInvoiceVersion?: number },
  payment: StarsCheckout,
): boolean {
  const invoice = parseStarsPayload(payment.payload);
  return invoice?.orderId === order.paymentOrderId && invoice.version <= (order.starsInvoiceVersion ?? 0)
    && order.paymentMethod === 'XTR' && payment.currency === 'XTR'
    && Number.isSafeInteger(payment.amount) && payment.amount > 0
    && order.amountStars === payment.amount && order.userId === payment.userId;
}
