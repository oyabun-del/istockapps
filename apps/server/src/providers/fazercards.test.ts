import { describe, expect, it, vi } from 'vitest';
import { FazerCards, redemptionCodes } from './fazercards.js';

describe('FazerCards', () => {
  it.each([
    [{ kind: 'card', categoryId: 'pubg_mobile', cardId: 'sku' }, 'giftcards/order', { category_id: 'pubg_mobile', card_id: 'sku', quantity: 1 }],
    [{ kind: 'topup', steamLogin: 'buyer', amount: '100.00' }, 'steam-topup/order', { steamLogin: 'buyer', currency: 'RUB', amount: '100.00' }],
    [{ kind: 'gift', appId: 123, subId: 456, region: 'RU', inviteUrl: 'https://s.team/p/a/b' }, 'steam-gifts/order', { app_id: 123, sub_id: 456, region: 'RU', invite_url: 'https://s.team/p/a/b' }],
    [{ kind: 'stars', username: '@receiver', quantity: 50 }, 'telegram/stars/buy', { telegram_username: '@receiver', quantity: 50 }],
  ] as const)('submits %j with a stable idempotency key', async (purchase, path, body) => {
    const fetcher = vi.fn().mockResolvedValue(Response.json({ ok: true, order: { id: 'ord-42', status: 'processing' } }));
    const api = new FazerCards('test-key', fetcher);

    await expect(api.submit(purchase, 'payment-uuid')).resolves.toMatchObject({ id: 'ord-42', status: 'processing' });
    expect(fetcher).toHaveBeenCalledWith(
      `https://api.fzr.cards/api/v2/${path}`,
      expect.objectContaining({ method: 'POST', headers: expect.objectContaining({
        'X-API-Key': 'test-key', 'Idempotency-Key': 'payment-uuid',
      }), body: JSON.stringify(body) }),
    );
  });

  it('does not expose the upstream error body', async () => {
    const fetcher = vi.fn().mockResolvedValue(Response.json({ error: 'sensitive data' }, { status: 503 }));
    await expect(new FazerCards('test-key', fetcher).status('ord-42')).rejects.toThrow('FazerCards HTTP 503');
  });

  it('only lists cards with positive stock that can be purchased individually', async () => {
    const sku = { name: '60 UC', price_usd: '1.0000', stock: 5, min_order_quantity: 1, max_order_quantity: 5 };
    const fetcher = vi.fn().mockResolvedValue(Response.json({ ok: true, offers: [
      { ...sku, card_id: 'available' },
      { ...sku, card_id: 'bulk-only', min_order_quantity: 2 },
      { ...sku, card_id: 'sold-out', stock: 0 },
      { ...sku, card_id: null },
    ] }));
    await expect(new FazerCards('test-key', fetcher).cards('pubg_mobile')).resolves.toEqual([
      { ...sku, card_id: 'available' },
    ]);
  });

  it('reads all gift-card category pages with the supplier cursor', async () => {
    const first = { category_id: 'apple_catalog_1', name: 'Apple Gift Card | JP' };
    const second = { category_id: 'ps_catalog_2', name: 'PlayStation®Store Wallet | UK' };
    const fetcher = vi.fn()
      .mockResolvedValueOnce(Response.json({
        ok: true, items: [first], meta: { has_more: true, next_cursor: 'page+/=' },
      }))
      .mockResolvedValueOnce(Response.json({
        ok: true, items: [second], meta: { has_more: false, next_cursor: null },
      }));

    await expect(new FazerCards('test-key', fetcher).cardCategories()).resolves.toEqual([first, second]);
    expect(fetcher.mock.calls.map(([url]) => url)).toEqual([
      'https://api.fzr.cards/api/v2/giftcards?limit=500',
      'https://api.fzr.cards/api/v2/giftcards?limit=500&cursor=page%2B%2F%3D',
    ]);
  });

  it('reads the catalog, regional offers, rates and login eligibility', async () => {
    const fetcher = vi.fn()
      .mockResolvedValueOnce(Response.json({ ok: true, games: [{ appid: 42, name: 'Game' }] }))
      .mockResolvedValueOnce(Response.json({ ok: true, offers: [{ sub_id: 17, name: 'Game', regions: [{ region: 'RU', price: '1' }] }] }))
      .mockResolvedValueOnce(Response.json({ ok: true, rates: { RUB: 100 } }))
      .mockResolvedValueOnce(Response.json({ ok: true, can_refill: false }));
    const api = new FazerCards('test-key', fetcher);
    await expect(api.games()).resolves.toEqual([{ appid: 42, name: 'Game' }]);
    expect(fetcher).toHaveBeenNthCalledWith(1, 'https://api.fzr.cards/api/v2/steam-gifts/games',
      expect.objectContaining({ method: 'GET' }));
    await expect(api.editions(42)).resolves.toMatchObject([{ sub_id: 17, regions: [{ region: 'RU' }] }]);
    await expect(api.rubRate()).resolves.toBe(100);
    await expect(api.canRefill('buyer')).resolves.toBe(false);
  });

  it('rejects a truncated Steam catalog instead of treating it as complete', async () => {
    const fetcher = vi.fn().mockResolvedValue(Response.json({
      ok: true, games: [{ appid: 42, name: 'Game' }], meta: { total: 101, returned: 1, truncated: true },
    }));
    await expect(new FazerCards('test-key', fetcher).games()).rejects.toThrow('Incomplete FazerCards Steam catalog');
  });

  it('extracts activation codes from the documented cards field', async () => {
    const fetcher = vi.fn().mockResolvedValue(Response.json({
      ok: true, order: { id: 'ord-42', status: 'completed', cards: [{ code: 'CODE' }, { pin: 'PIN' }, ''] },
    }));
    expect(redemptionCodes(await new FazerCards('test-key', fetcher).status('ord-42'))).toEqual(['CODE', 'PIN']);
  });
});
