import { describe, expect, it, vi } from 'vitest';
import { FazerCards } from './fazercards.js';

describe('FazerCards', () => {
  it.each([
    [{ kind: 'card', categoryId: 'pubg_mobile', cardId: 'sku' }, 'giftcards/order', { category_id: 'pubg_mobile', card_id: 'sku', quantity: 1 }],
    [{ kind: 'topup', steamLogin: 'buyer', amount: '100.00' }, 'steam-topup/order', { steamLogin: 'buyer', currency: 'RUB', amount: '100.00' }],
    [{ kind: 'gift', appId: 123, subId: 456, region: 'RU', inviteUrl: 'https://s.team/p/a/b' }, 'steam-gifts/order', { app_id: 123, sub_id: 456, region: 'RU', invite_url: 'https://s.team/p/a/b' }],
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
});
