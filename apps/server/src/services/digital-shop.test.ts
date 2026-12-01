import { describe, expect, it, vi } from 'vitest';
import { DigitalShop } from './digital-shop.js';
import { CategoryMarkup, parseMarkupPercent } from './category-markup.js';
import { MemorySettingRepository } from '../repositories/memory/settings-repositories.js';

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
  it('updates prices immediately across regions, isolates categories, and distinguishes zero from reset', async () => {
    const { api } = setup();
    const markup = new CategoryMarkup(new MemorySettingRepository(), 1000);
    const shop = new DigitalShop(api, 100, markup);
    await expect(shop.cards('roblox_ru')).resolves.toMatchObject([{ priceKopecks: 11_000 }]);
    await expect(markup.save('roblox', null, 0)).resolves.toBe(true);
    await expect(shop.cards('roblox_ru')).resolves.toMatchObject([{ priceKopecks: 10_000 }]);
    expect(api.cards).toHaveBeenCalledTimes(1);
    await expect(shop.cards('roblox_us')).resolves.toMatchObject([{ priceKopecks: 10_000 }]);
    await expect(shop.cards('pubg_mobile')).resolves.toMatchObject([{ priceKopecks: 11_000 }]);
    const purchase = { kind: 'card', categoryId: 'roblox_ru', cardId: 'sku' } as const;
    await expect(shop.quote(purchase)).resolves.toMatchObject({ priceKopecks: 10_000 });
    const saved = await markup.get('roblox');
    await expect(markup.save('roblox', saved.version, null)).resolves.toBe(true);
    await expect(shop.quote(purchase)).resolves.toMatchObject({ priceKopecks: 11_000 });
  });

  it('rejects an old confirmation after another admin changes the same category', async () => {
    const markup = new CategoryMarkup(new MemorySettingRepository(), 1000);
    await expect(markup.save('steam_gift', null, 1250)).resolves.toBe(true);
    await expect(markup.save('steam_gift', null, 2500)).resolves.toBe(false);
    await expect(markup.get('steam_gift')).resolves.toMatchObject({ bps: 1250, inherited: false });
  });

  it('uses independent rates for Steam top-ups, Steam gifts and Telegram Stars', async () => {
    const { api } = setup();
    const markup = new CategoryMarkup(new MemorySettingRepository(), 1000);
    await markup.save('steam_topup', null, 2500);
    await markup.save('steam_gift', null, 5000);
    await markup.save('telegram_stars', null, 7500);
    const shop = new DigitalShop(api, 100, markup, ['topup', 'gift', 'stars'], async () => ({
      price_per_star: '0.02', min_amount: 50, max_amount: 100_000,
    }));
    await expect(shop.quote({ kind: 'topup', steamLogin: 'buyer', amount: '100.00' }))
      .resolves.toMatchObject({ priceKopecks: 12_500 });
    await expect(shop.editions(42)).resolves.toMatchObject([{ regions: [{ priceKopecks: 30_000 }] }]);
    await expect(shop.quote({ kind: 'stars', username: '@receiver', quantity: 50 }))
      .resolves.toMatchObject({ priceKopecks: 17_500 });
  });

  it.each([
    ['0%', 0], ['12,5', 1250], ['12.05%', 1205], ['100', 10_000],
    ['100.01', null], ['-1', null], ['0.001', null], ['2e1', null],
  ])('parses markup %j as %j basis points', (text, bps) => {
    expect(parseMarkupPercent(text)).toBe(bps);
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
