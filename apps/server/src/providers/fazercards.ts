import type { DigitalPurchaseInput } from '@istock/shared';
import { z } from 'zod';

const BASE = 'https://api.fzr.cards/api/v2';
export type FazerPurchase = DigitalPurchaseInput;

const orderId = z.string().regex(/^ord-\d+$/);
const orderResponse = z.object({
  order: z.object({ id: orderId, status: z.string(), cards: z.unknown().optional(), payload: z.unknown().optional() }),
});
export type FazerOrder = z.infer<typeof orderResponse>['order'];

const cardList = z.array(z.union([
  z.string(),
  z.object({ code: z.string() }),
  z.object({ pin: z.string() }),
]));
const cardPayload = z.object({ cards: z.unknown().optional(), codes: z.unknown().optional() });

export function redemptionCodes(order: FazerOrder): string[] {
  const payload = cardPayload.safeParse(order.payload);
  for (const candidate of [order.cards, payload.data?.cards, payload.data?.codes]) {
    const parsed = cardList.safeParse(candidate);
    if (!parsed.success) continue;
    const codes = parsed.data.map((card) => typeof card === 'string' ? card : 'code' in card ? card.code : card.pin);
    if (codes.some((code) => code.trim())) return codes.filter((code) => code.trim());
  }
  return [];
}
const amount = z.string().regex(/^\d+(?:\.\d+)?$/);
export const fazerSku = z.string().regex(/^[A-Za-z0-9._-]{1,128}$/);
const cardCategoriesPage = z.object({
  items: z.array(z.object({ category_id: z.string(), name: z.string() })),
  meta: z.object({ has_more: z.boolean(), next_cursor: z.string().nullish() }),
});

export class FazerCards {
  constructor(private readonly apiKey: string, private readonly fetcher: typeof fetch = fetch) {}

  private async request<T>(path: string, schema: z.ZodType<T>, body?: object, key?: string): Promise<T> {
    const response = await this.fetcher(`${BASE}/${path}`, {
      method: body ? 'POST' : 'GET',
      headers: {
        Accept: 'application/json',
        'X-API-Key': this.apiKey,
        ...(body && { 'Content-Type': 'application/json' }),
        ...(key && { 'Idempotency-Key': key }),
      },
      redirect: 'error',
      signal: AbortSignal.timeout(10_000),
      body: body && JSON.stringify(body),
    });
    if (!response.ok) throw new Error(`FazerCards HTTP ${response.status}`);
    const raw: unknown = await response.json().catch(() => null);
    if (!z.object({ ok: z.literal(true) }).safeParse(raw).success) throw new Error('FazerCards request failed');
    const parsed = schema.safeParse(raw);
    if (!parsed.success) throw new Error('Invalid FazerCards response');
    return parsed.data;
  }

  async submit(purchase: FazerPurchase, key: string) {
    switch (purchase.kind) {
      case 'card':
        return (await this.request('giftcards/order', orderResponse, {
          category_id: purchase.categoryId, card_id: purchase.cardId, quantity: 1,
        }, key)).order;
      case 'topup':
        return (await this.request('steam-topup/order', orderResponse, {
          steamLogin: purchase.steamLogin, currency: 'RUB', amount: purchase.amount,
        }, key)).order;
      case 'gift':
        return (await this.request('steam-gifts/order', orderResponse, {
          app_id: purchase.appId, sub_id: purchase.subId, region: purchase.region, invite_url: purchase.inviteUrl,
        }, key)).order;
      case 'stars':
        return (await this.request('telegram/stars/buy', orderResponse, {
          telegram_username: purchase.username, quantity: purchase.quantity,
        }, key)).order;
    }
  }

  async status(id: string) {
    return (await this.request(`orders/${orderId.parse(id)}`, orderResponse)).order;
  }

  async cardCategories() {
    const categories: z.infer<typeof cardCategoriesPage>['items'] = [];
    const cursors = new Set<string>();
    const query = new URLSearchParams({ limit: '500' });
    for (;;) {
      const { items, meta } = await this.request(`giftcards?${query}`, cardCategoriesPage);
      categories.push(...items);
      if (!meta.has_more) return categories;

      const next = meta.next_cursor;
      if (!next || cursors.has(next)) throw new Error('Invalid FazerCards catalog cursor');
      cursors.add(next);
      query.set('cursor', next);
    }
  }

  async cards(category: string) {
    const result = await this.request(`giftcards/cards?category_id=${encodeURIComponent(category)}`, z.object({
      offers: z.array(z.object({
        card_id: z.string().nullable(), name: z.string(), stock: z.number(), price_usd: amount,
        min_order_quantity: z.number(), max_order_quantity: z.number(),
      })),
    }));
    return result.offers.flatMap((card) => {
      const id = fazerSku.safeParse(card.card_id);
      return id.success && card.stock > 0 && card.min_order_quantity <= 1 && card.max_order_quantity >= 1
        ? [{ ...card, card_id: id.data }] : [];
    });
  }

  async games() {
    const { games, meta } = await this.request('steam-gifts/games', z.object({
      games: z.array(z.object({ appid: z.number().int().positive(), name: z.string() })),
      meta: z.object({ truncated: z.boolean() }).optional(),
    }));
    if (meta?.truncated) throw new Error('Incomplete FazerCards Steam catalog');
    return games;
  }

  async editions(appId: number) {
    return (await this.request(`steam-gifts/games/${appId}`, z.object({
      offers: z.array(z.object({
        sub_id: z.number().int().positive(), name: z.string(),
        regions: z.array(z.object({ region: z.string(), price: amount })),
      })),
    }))).offers;
  }

  async rubRate() {
    return (await this.request('steam-topup/rates', z.object({
      rates: z.object({ RUB: z.number().positive() }),
    }))).rates.RUB;
  }

  async canRefill(steamLogin: string) {
    return (await this.request('steam-topup/check-login', z.object({ can_refill: z.boolean() }), { steamLogin })).can_refill;
  }

  async starsRate() {
    return this.request('telegram/stars', z.object({
      price_per_star: amount, min_amount: z.number().int().positive(), max_amount: z.number().int().positive(),
    }));
  }
}
