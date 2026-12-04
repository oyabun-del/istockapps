import { createPublicKey, verify, type KeyObject } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { MAX_ORDER_TOTAL_KOPECKS } from '@istock/shared';
import { z } from 'zod';
import { AppError } from '../lib/app-error.js';

const API = 'https://dg-api.wata.pro/api';
const terms = z.object({ starPrice: z.number().positive(), minPrice: z.number().positive() });
const receipt = z.object({
  orderId: z.string(), username: z.string(), count: z.number().int(), amount: z.number().positive(),
});
const created = receipt.extend({ paymentLink: z.url({ protocol: /^https$/ }) });
const snapshot = receipt.extend({ status: z.enum(['Pending', 'Review', 'Paid', 'Success', 'Fail', 'Refunded']) });
export type WataStatus = z.infer<typeof snapshot>['status'];
export type WataPurchase = { id: string; username: string; count: number; amountKopecks: number };
export type ReviewAction = 'confirm' | 'reject';

export class WataError extends Error {
  constructor(readonly status: number, readonly code: string, readonly retryAfterMs = 0) {
    super(`WATA HTTP ${status} ${code}`);
  }
}

function checkReceipt(order: WataPurchase, response: z.infer<typeof receipt>) {
  if (order.id !== response.orderId || order.username !== response.username.replace(/^@/, '').toLowerCase()
    || order.count !== response.count || !new Prisma.Decimal(response.amount).mul(100).equals(order.amountKopecks)) {
    throw new Error('WATA order details mismatch');
  }
}

export function wataRetailPrice(minimum: Prisma.Decimal, markupBps: number) {
  const total = minimum.mul(10_000 + markupBps).div(10_000).ceil();
  const upperBound = minimum.mul(1.5).floor();
  const payable = Prisma.Decimal.min(total, upperBound).toNumber();
  if (!Number.isSafeInteger(payable) || minimum.gt(payable) || payable > MAX_ORDER_TOTAL_KOPECKS) {
    throw new AppError('ORDER_AMOUNT_TOO_LARGE', 'Стоимость вне допустимого диапазона. Измените количество Stars.');
  }
  return { payable, limited: total.gt(upperBound) };
}

export class WataStars {
  private key?: { value: KeyObject; until: number };
  constructor(private readonly token: string, private readonly markupBps: number | (() => Promise<number>),
    private readonly fetcher = fetch) {}

  private async request(path: string, method = 'GET', body?: object): Promise<unknown> {
    const response = await this.fetcher(API + path, {
      method, redirect: 'error', signal: AbortSignal.timeout(60_000),
      headers: { authorization: `Bearer ${this.token}`, 'content-type': 'application/json' },
      body: body && JSON.stringify(body),
    });
    const data: unknown = await response.json().catch(() => null);
    if (!response.ok) {
      const error = z.object({ error: z.object({ code: z.string().regex(/^[A-Z]+_\d+$/) }) }).safeParse(data);
      throw new WataError(response.status, error.success ? error.data.error.code : '',
        (Number(response.headers.get('retry-after')) || 0) * 1000);
    }
    return data;
  }

  async minimumKopecks(username: string, count: number): Promise<Prisma.Decimal> {
    const price = terms.parse(await this.request('/stars/price?username=' + encodeURIComponent(username)));
    return new Prisma.Decimal(price.minPrice).mul(count).mul(100);
  }

  async quote(username: string, count: number): Promise<number> {
    const minimum = await this.minimumKopecks(username, count);
    const markup = typeof this.markupBps === 'function' ? await this.markupBps() : this.markupBps;
    return wataRetailPrice(minimum, markup).payable;
  }

  async create(order: WataPurchase, returnUrl: string) {
    const response = created.parse(await this.request('/stars', 'POST', {
      orderId: order.id, username: order.username, count: order.count, amount: order.amountKopecks / 100,
      description: `Telegram Stars · ${order.count} · @${order.username}`,
      successRedirectUrl: returnUrl, failRedirectUrl: returnUrl,
    }));
    checkReceipt(order, response);
    return response.paymentLink;
  }

  async status(order: WataPurchase): Promise<WataStatus> {
    const response = snapshot.parse(await this.request('/stars/order/' + order.id));
    checkReceipt(order, response);
    return response.status;
  }

  async decide(id: string, action: ReviewAction) {
    await this.request(`/stars/order/${id}/${action}`, 'POST');
  }

  async authentic(raw: Buffer, signature: string) {
    if (!/^[\w+/=]{128,1024}$/.test(signature)) return false;
    if (!this.key || this.key.until <= Date.now()) {
      const response = await this.fetcher('https://api.wata.pro/api/h2h/public-key', {
        redirect: 'error', signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok) throw new Error('WATA verification key unavailable');
      const { value } = z.object({ value: z.string() }).parse(await response.json());
      this.key = { value: createPublicKey(value), until: Date.now() + 300_000 };
    }
    return verify('RSA-SHA512', raw, this.key.value, Buffer.from(signature, 'base64'));
  }
}
