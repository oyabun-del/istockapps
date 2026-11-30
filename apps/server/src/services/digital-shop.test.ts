import { describe, expect, it, vi } from 'vitest';
import { DigitalShop } from './digital-shop.js';

function setup() {
  const api = {
    cards: vi.fn().mockResolvedValue([{ card_id: 'sku', name: '60 UC', price_usd: '1.0000' }]),
    editions: vi.fn().mockResolvedValue([{ sub_id: 17, name: 'Test game', regions: [{ region: 'KZ', price: '2.00' }] }]),
    games: vi.fn().mockResolvedValue([{ appid: 42, name: 'Test game' }]),
    rubRate: vi.fn().mockResolvedValue(100),
    canRefill: vi.fn().mockResolvedValue(true),
  };
  return { api, shop: new DigitalShop(api, 100, 1000) };
}

describe('digital shop quotes', () => {
  it('uses the supplier price and server markup and rereads offers at checkout', async () => {
    const { api, shop } = setup();
    const input = { kind: 'card', categoryId: 'pubg_mobile', cardId: 'sku' } as const;
    await expect(shop.cards('pubg_mobile')).resolves.toMatchObject([{ priceKopecks: 11_000 }]);
    api.cards.mockResolvedValue([]);
    await expect(shop.quote(input)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('rejects categories outside the shop assortment without contacting FazerCards', async () => {
    const { api, shop } = setup();
    await expect(shop.cards('unknown')).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(api.cards).not.toHaveBeenCalled();
  });

  it('rejects a Steam Gift for an unavailable region', async () => {
    const { shop } = setup();
    await expect(shop.quote({ kind: 'gift', appId: 42, subId: 17, region: 'RU', inviteUrl: 'https://s.team/p/a/b' }))
      .rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('checks a Steam login before providing a payable quote', async () => {
    const { shop, api } = setup();
    api.canRefill.mockResolvedValue(false);
    await expect(shop.quote({ kind: 'topup', steamLogin: 'buyer', amount: '100.00' }))
      .rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    expect(api.canRefill).toHaveBeenCalledWith('buyer');
  });
});
