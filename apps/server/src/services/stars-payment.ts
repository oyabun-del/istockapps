import type { Order } from '../domain/models.js';

export interface StarsCheckout {
  userId: number;
  amount: number;
  currency: string;
  payload: string;
}

export interface StarsGateway {
  kopecksPerStar: number;
  createInvoice(order: Order): Promise<string>;
  refund(userId: number, chargeId: string): Promise<void>;
}

export function starsForKopecks(kopecks: number, kopecksPerStar: number): number {
  return Math.ceil(kopecks / kopecksPerStar);
}

export function matchesStarsCheckout(
  order: Pick<Order, 'userId' | 'paymentOrderId' | 'amountStars'> & { paymentMethod: string },
  payment: StarsCheckout,
): boolean {
  return order.paymentMethod === 'XTR' && payment.currency === 'XTR'
    && Number.isSafeInteger(payment.amount) && payment.amount > 0
    && order.amountStars === payment.amount && order.userId === payment.userId && order.paymentOrderId === payment.payload;
}
