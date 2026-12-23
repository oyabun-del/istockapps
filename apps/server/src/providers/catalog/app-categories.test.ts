import { describe, expect, it } from 'vitest';
import { categorize, visibleCategories } from './app-categories.js';

const of = (name: string, id = 'app_x') => categorize({ id, name });

describe('categorize', () => {
  it.each([
    ['СберБанк Онлайн', 'banks'],
    ['Озон Банк', 'banks'],
    ['Озон', 'shopping'],
    ['СберЗвук (My Flow)', 'music'],
    ['СберДиск', 'communication'],
    ['СберБизнес (Al dente)', 'business'],
    ['ВК Почта', 'communication'],
    ['ВК Видео', 'movies'],
    ['ВК Музыка', 'music'],
    ['ВТБ Инвестиции', 'investments'],
    ['Т‑Бизнес', 'business'],
    ['ЮМани (UraniaTime)', 'payments'],
    ['АЗС Газпром', 'auto'],
    ['Яндекс Карты', 'travel'],
    ['Госуслуги', 'public'],
    ['Альфа Страхование', 'health'],
    ['Happ Plus', 'vpn'],
    ['Т-Банк', 'banks'],
    ['ВТБ Онлайн', 'banks'],
    ['Альфа-Банк', 'banks'],
    ['Happ Proxy Utility', 'vpn'],
    ['V2Box - V2ray Client VPN', 'vpn'],
    ['ChatGPT', 'ai'],
    ['Claude by Anthropic', 'ai'],
    ['Perplexity - Ask Anything', 'ai'],
    ['Meta AI', 'ai'],
    ['Кинопоиск', 'movies'],
    ['Okko: фильмы и сериалы', 'movies'],
    ['Netflix', 'movies'],
    ['Telegram Messenger', 'social'],
    ['WhatsApp Messenger', 'social'],
    ['OK', 'social'],
    ['ВКонтакте', 'social'],
    ['Roblox', 'games'],
    ['Brawl Stars', 'games'],
  ])('%s → %s', (name, category) => {
    expect(of(name)).toBe(category);
  });

  it('matches short names as whole words only', () => {
    expect(of('Airbnb')).toBe('other');
    expect(of('Maxim — заказ такси')).toBe('other');
    expect(of('Booking.com')).toBe('other');
  });

  it('puts unknown apps into "other"', () => {
    expect(of('Бизнес')).toBe('other');
  });

  it('lets a manual override by id win over the name rules', () => {
    expect(categorize({ id: 'app_tg', name: 'Telegram' }, { app_tg: 'vpn' })).toBe('vpn');
  });
});

describe('visibleCategories', () => {
  it('lists "all" first and only non-empty categories in the fixed order', () => {
    const groups = visibleCategories(['other', 'vpn', 'banks', 'banks'].map((categoryId) => ({ categoryId })));
    expect(groups.map(({ id, count }) => [id, count])).toEqual([
      ['all', 4], ['banks', 2], ['vpn', 1], ['other', 1],
    ]);
  });

  it('hides the chips when every app falls into one category', () => {
    expect(visibleCategories([{ categoryId: 'other' }]).map((c) => c.id)).toEqual(['all']);
  });
});
