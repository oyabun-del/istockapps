import { describe, expect, it, vi } from 'vitest';
import { DigitalShop } from './digital-shop.js';

function setup() {
  const api = {
    cardCategories: vi.fn().mockResolvedValue([]),
    cards: vi.fn().mockResolvedValue([{ card_id: 'sku', name: '60 UC', price_usd: '1.0000' }]),
    editions: vi.fn().mockResolvedValue([{ sub_id: 17, name: 'Test game', regions: [{ region: 'KZ', price: '2.00' }] }]),
    games: vi.fn().mockResolvedValue([{ appid: 42, name: 'Test game' }]),
    rubRate: vi.fn().mockResolvedValue(100),
    canRefill: vi.fn().mockResolvedValue(true),
  };
  return { api, shop: new DigitalShop(api, 100, 1000) };
}

describe('Steam gift catalog search', () => {
  it('finds titles beyond the first 100 and matches case and surrounding whitespace', async () => {
    const { api, shop } = setup();
    const wanted = { appid: 101, name: 'The Ёлка Game' };
    api.games.mockResolvedValue([
      ...Array.from({ length: 100 }, (_, index) => ({ appid: index + 1, name: `Game ${index + 1}` })),
      wanted,
    ]);

    await expect(shop.games('  елка  ')).resolves.toEqual([wanted]);
    await expect(shop.games('missing')).resolves.toEqual([]);
    await expect(shop.games()).resolves.toHaveLength(100);
    expect(api.games).toHaveBeenCalledTimes(1);
  });

  it('limits broad results and puts exact and prefix matches first', async () => {
    const { api, shop } = setup();
    api.games.mockResolvedValue([
      ...Array.from({ length: 40 }, (_, index) => ({ appid: index + 1, name: `Other Game ${index + 1}` })),
      { appid: 41, name: 'Game sequel' }, { appid: 42, name: 'Game' },
    ]);

    const results = await shop.games('game');
    expect(results).toHaveLength(30);
    expect(results.slice(0, 2).map(({ appid }) => appid)).toEqual([42, 41]);
  });

  it('shares in-flight requests and serves the last catalog after an unsuccessful refresh', async () => {
    const { api, shop } = setup();
    const first = { appid: 42, name: 'Test game' };
    const updated = { appid: 43, name: 'Updated game' };
    const now = vi.spyOn(Date, 'now').mockReturnValue(0);
    api.games.mockResolvedValueOnce([first]).mockRejectedValueOnce(new Error('Supplier unavailable'))
      .mockResolvedValueOnce([updated]);
    try {
      await expect(Promise.all([shop.games('test'), shop.games('game')])).resolves.toEqual([[first], [first]]);
      now.mockReturnValue(60_001);
      await expect(shop.games('test')).resolves.toEqual([first]);
      expect(api.games).toHaveBeenCalledTimes(1);

      now.mockReturnValue(30 * 60_000);
      await expect(Promise.all([shop.games('test'), shop.games('game')])).resolves.toEqual([[first], [first]]);
      now.mockReturnValue(31 * 60_000);
      await expect(shop.games('test')).resolves.toEqual([first]);
      expect(api.games).toHaveBeenCalledTimes(2);

      now.mockReturnValue(34 * 60_000);
      await expect(shop.games('game')).resolves.toEqual([updated]);
      expect(api.games).toHaveBeenCalledTimes(3);
    } finally {
      now.mockRestore();
    }
  });

  it('reports a cold catalog failure and delays further supplier calls', async () => {
    const { api, shop } = setup();
    api.games.mockRejectedValueOnce(new Error('Supplier unavailable'));
    const now = vi.spyOn(Date, 'now').mockReturnValue(0);
    try {
      await expect(shop.games('game')).rejects.toThrow('Supplier unavailable');
      now.mockReturnValue(60_001);
      await expect(shop.games('test')).rejects.toThrow('Supplier unavailable');
      expect(api.games).toHaveBeenCalledTimes(1);
      now.mockReturnValue(4 * 60_000);
      await expect(shop.games('test')).resolves.toEqual([{ appid: 42, name: 'Test game' }]);
    } finally {
      now.mockRestore();
    }
  });
});

describe('digital shop quotes', () => {
  it('discovers regional Apple and PlayStation cards and uses their platform markups', async () => {
    const { api } = setup();
    api.cardCategories.mockResolvedValue([
      { category_id: 'category_1', name: 'Apple Gift Card | JP' },
      { category_id: 'category_2', name: 'iTunes Gift Card (UAE)' },
      { category_id: 'category_3', name: 'PlayStation®Store Wallet | UK' },
      { category_id: 'category_4', name: 'PlayStation Network Card (GB)' },
      { category_id: 'category_5', name: 'PlayStation Saudi Arabia (KSA) (V2)' },
      { category_id: 'category_6', name: 'Apple Music Gift Card (CA)' },
      { category_id: 'category_7', name: 'Playstation Gift Card USD' },
      { category_id: 'playstation_kr', name: 'PlayStation Network Card (JP)' },
      { category_id: 'playstation_gift_card_inr', name: 'Playstation Gift Card INR' },
    ]);
    const shop = new DigitalShop(api, 100, { defaultBps: 0, byCategory: { apple: 1000, playstation: 2000 } });

    const catalog = await shop.categories();
    const added = catalog.filter(({ id }) => id.startsWith('category_') || id === 'playstation_kr');
    expect(added).toMatchObject([
      { id: 'category_1', section: 'app-store', regionCode: 'JP' },
      { id: 'category_2', section: 'app-store', regionCode: 'AE' },
      { id: 'category_3', section: 'playstation', regionCode: 'GB' },
      { id: 'category_4', section: 'playstation', regionCode: 'GB' },
      { id: 'category_5', section: 'playstation', regionCode: 'SA' },
    ]);
    await expect(shop.cards('category_1')).resolves.toMatchObject([{ priceKopecks: 11_000 }]);
    await expect(shop.quote({ kind: 'card', categoryId: 'category_4', cardId: 'sku' }))
      .resolves.toMatchObject({ priceKopecks: 12_000 });
    expect(api.cards.mock.calls).toEqual([['category_1'], ['category_4']]);
    expect(api.cardCategories).toHaveBeenCalledTimes(1);
    expect(catalog).toContainEqual({
      id: 'playstation_gift_card_inr', name: 'Playstation Gift Card INR', section: 'playstation', regionCode: 'IN',
    });
  });

  it('keeps already discovered categories available when a catalog refresh fails', async () => {
    const { api, shop } = setup();
    api.cardCategories.mockResolvedValueOnce([{ category_id: 'apple_br', name: 'Apple Gift Card BR' }])
      .mockRejectedValueOnce(new Error('Supplier unavailable'));
    const now = vi.spyOn(Date, 'now').mockReturnValue(0);
    try {
      const catalog = await shop.categories();
      expect(catalog).toContainEqual({ id: 'apple_br', name: 'Apple Gift Card BR', section: 'app-store', regionCode: 'BR' });
      now.mockReturnValue(60_001);
      await expect(shop.categories()).resolves.toEqual(catalog);
      await expect(shop.cards('apple_br')).resolves.toHaveLength(1);
      expect(api.cardCategories).toHaveBeenCalledTimes(2);
    } finally {
      now.mockRestore();
    }
  });

  it('uses the same category rate across regions and preserves explicit zero at checkout', async () => {
    const { api } = setup();
    const shop = new DigitalShop(api, 100, { defaultBps: 1000, byCategory: { roblox: 0 } });
    await expect(shop.cards('roblox_ru')).resolves.toMatchObject([{ priceKopecks: 10_000 }]);
    await expect(shop.cards('roblox_us')).resolves.toMatchObject([{ priceKopecks: 10_000 }]);
    await expect(shop.cards('pubg_mobile')).resolves.toMatchObject([{ priceKopecks: 11_000 }]);
    const purchase = { kind: 'card', categoryId: 'roblox_ru', cardId: 'sku' } as const;
    await expect(shop.quote(purchase)).resolves.toMatchObject({ priceKopecks: 10_000 });
  });

  it('uses independent rates for Steam top-ups, Steam gifts and Telegram Stars', async () => {
    const { api } = setup();
    const markup = {
      defaultBps: 1000,
      byCategory: { steam_topup: 2500, steam_gift: 5000, telegram_stars: 7500 },
    };
    const shop = new DigitalShop(api, 100, markup, ['topup', 'gift', 'stars'], async () => ({
      price_per_star: '0.02', min_amount: 50, max_amount: 100_000,
    }));
    await expect(shop.quote({ kind: 'topup', steamLogin: 'buyer', amount: '100.00' }))
      .resolves.toMatchObject({ priceKopecks: 12_500 });
    await expect(shop.editions(42)).resolves.toMatchObject([{ regions: [{ priceKopecks: 30_000 }] }]);
    await expect(shop.quote({ kind: 'stars', username: '@receiver', quantity: 50 }))
      .resolves.toMatchObject({ priceKopecks: 17_500 });
  });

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

  it('rejects a Steam top-up quote when the payable total exceeds the order limit', async () => {
    const { api, shop } = setup();
    const purchase = { kind: 'topup', steamLogin: 'buyer', amount: '10000.00' } as const;
    await expect(shop.quote(purchase)).rejects.toMatchObject({
      code: 'ORDER_AMOUNT_TOO_LARGE', message: expect.stringContaining('Уменьшите сумму зачисления'),
    });
    await expect(new DigitalShop(api, 100, 0).quote(purchase)).resolves.toMatchObject({ priceKopecks: 1_000_000 });
  });

  it('quotes the selected Steam Gift and converts RUB topups with the supplier rate', async () => {
    const { shop } = setup();
    await expect(shop.games()).resolves.toEqual([{ appid: 42, name: 'Test game' }]);
    await expect(shop.editions(42)).resolves.toMatchObject([{ regions: [{ region: 'KZ', priceKopecks: 22_000 }] }]);
    await expect(shop.quote({ kind: 'gift', appId: 42, subId: 17, region: 'KZ', inviteUrl: 'https://s.team/p/a/b' }))
      .resolves.toMatchObject({ priceKopecks: 22_000 });
    await expect(shop.quote({ kind: 'topup', steamLogin: 'buyer', amount: '100.00' }))
      .resolves.toMatchObject({ priceKopecks: 11_000 });
  });

  it('lets operators roll out cards independently of the Steam products', async () => {
    const { api } = setup();
    const cardsOnly = new DigitalShop(api, 100, 0, ['card']);
    await expect(cardsOnly.cards('pubg_mobile')).resolves.toHaveLength(1);
    await expect(cardsOnly.quote({ kind: 'topup', steamLogin: 'buyer', amount: '100.00' }))
      .rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(api.canRefill).not.toHaveBeenCalled();
  });
});
