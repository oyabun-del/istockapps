import { describe, expect, it } from 'vitest';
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
