import type { AppDto, CategoryDto } from '@istock/shared';
import { ALL_CATEGORY } from './catalog-provider.js';

/**
 * Install-IOS sends no categories, so the shop assigns them by app name.
 * Order here is the order of the categories in the Mini App.
 */
export const APP_CATEGORY_IDS = [
  'banks', 'investments', 'payments', 'business', 'shopping', 'auto', 'travel', 'social',
  'music', 'movies', 'ai', 'vpn', 'communication', 'public', 'health', 'games', 'other',
] as const;
export type AppCategoryId = (typeof APP_CATEGORY_IDS)[number];

export const OTHER_CATEGORY: AppCategoryId = 'other';

const TITLES: Record<AppCategoryId, Omit<CategoryDto, 'id'>> = {
  banks: { title: 'Банки', icon: 'account_balance' },
  investments: { title: 'Инвестиции', icon: 'monitoring' },
  payments: { title: 'Платежи', icon: 'credit_card' },
  business: { title: 'Бизнес', icon: 'business_center' },
  shopping: { title: 'Покупки', icon: 'shopping_cart' },
  auto: { title: 'Авто и АЗС', icon: 'directions_car' },
  travel: { title: 'Карты и поездки', icon: 'map' },
  social: { title: 'Общение', icon: 'forum' },
  music: { title: 'Музыка', icon: 'music_note' },
  movies: { title: 'Кино и видео', icon: 'movie' },
  ai: { title: 'Нейросети', icon: 'auto_awesome' },
  vpn: { title: 'VPN', icon: 'vpn_lock' },
  communication: { title: 'Связь и почта', icon: 'mail' },
  public: { title: 'Госуслуги', icon: 'description' },
  health: { title: 'Здоровье и страхование', icon: 'health_and_safety' },
  games: { title: 'Игры', icon: 'sports_esports' },
  other: { title: 'Другое', icon: 'apps' },
};

export const ALL_CATEGORY_DTO: CategoryDto = { id: ALL_CATEGORY, title: 'Все', icon: 'grid_view' };

export function categoryDto(id: AppCategoryId): CategoryDto {
  return { id, ...TITLES[id] };
}

const NOT_WORD = '[^\\p{L}\\p{N}]';

/**
 * Whole words by default, so "ai" does not find "Airbnb"; a trailing `*` matches the start of a word
 * instead: "сбер*" finds "СберБанк".
 */
function words(...list: string[]): RegExp {
  const parts = list.map((entry) => {
    const isStem = entry.endsWith('*');
    const escaped = (isStem ? entry.slice(0, -1) : entry).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return isStem ? escaped : `${escaped}(?=${NOT_WORD}|$)`;
  });
  return new RegExp(`(?:^|${NOT_WORD})(?:${parts.join('|')})`, 'iu');
}

/** Rules in priority order: the first match wins. */
const RULES: ReadonlyArray<readonly [AppCategoryId, RegExp]> = [
  ['vpn', /vpn|proxy|прокси|v2raytun/iu],
  ['vpn', words('happ')],
  ['investments', words('инвест*', 'investments', 'бкс', 'альфа капитал', 'брокер*')],
  ['health', words('страхован*', 'согаз', 'еаптека', 'к врачу', 'аптека*', 'здоровье')],
  ['music', words('музыка', 'музыку', 'music', 'сберзвук', 'звук', 'spotify', 'soundcloud', 'zvuk')],
  ['communication', words('мобайл', 'сбердиск', 'вк почта', 'майл почта', 'майл облако', 'yota', 'gmail', 'яндекс диск')],
  ['business', words('сбербизнес', 'вк workspace', 'вк админ', 'закупки роснефть', 'wb бизнес', 'лукойл бизнес',
    'роснефть бизнес', 'русский стандарт бизнес', 'т бизнес', 'альфа бизнес', 'втб бизнес', 'россельхоз бизнес')],
  ['payments', words('юmoney', 'юмани', 'yoomoney', 'mir pay', 'мир pay', 'сбп', 'яндекс пэй', 'мтс pay', 'мтс деньги')],
  ['auto', words('автодор', 'автотека', 'азс', 'зсд', 'haraba', 'teboil', 'рн карт', 'авто ру')],
  ['travel', words('яндекс go', 'яндекс карты', '2гис', '2gis', 's7 airlines', 'ржд', 'авиасейлс')],
  ['public', words('госуслуги', 'гос услуги', 'почта россии', 'мой налог', 'карта жителя')],
  [
    'ai',
    words('chatgpt', 'gpt*', 'openai', 'claude', 'gemini', 'perplexity', 'deepseek', 'midjourney', 'grok', 'copilot',
      'gigachat', 'гигачат', 'маруся', 'алиса', 'нейро*', 'ai', 'ии'),
  ],
  [
    'banks',
    words('банк*', 'bank*', 'сбер*', 'sber*', 'тинькофф', 'tinkoff', 'т-банк', 't-bank', 'втб', 'vtb', 'альфа*', 'alfa*',
      'газпромбанк', 'райффайзен*', 'raiffeisen*', 'открытие', 'совкомбанк', 'халва', 'росбанк', 'мкб', 'псб', 'psb',
      'россельхоз*', 'уралсиб', 'ак барс', 'новикомбанк', 'сургутнефтегазбанк', 'убрир', 'бспб', 'кубань кредит'),
  ],
  [
    'movies',
    words('окко', 'вк видео', 'премьер', 'кинопоиск', 'kinopoisk', 'okko', 'иви', 'ivi', 'wink', 'premier', 'кион', 'kion', 'амедиатека',
      'amediateka', 'more.tv', 'netflix', 'hbo', 'disney*', 'кино*', 'фильм*', 'сериал*', 'rutube', 'youtube', 'twitch'),
  ],
  [
    'social',
    words('макс', 'вк мессенджер', 'вк знакомства', 'telegram*', 'телеграм*', 'whatsapp*', 'instagram', 'вконтакте', 'vk', 'одноклассники', 'ok', 'max', 'tiktok',
      'facebook', 'messenger', 'discord', 'threads', 'twitter', 'snapchat', 'viber', 'signal', 'дзен'),
  ],
  ['shopping', words('авито', 'avito', 'лемана про', 'озон', 'ozon', 'лента', 'poizon', 'мегамаркет', 'юла',
    'едадил', 'wildberries', 'ашан', 'купер')],
  [
    'games',
    words('game*', 'игр*', 'roblox', 'minecraft', 'brawl stars', 'clash*', 'pubg*', 'standoff*', 'genshin*', 'fortnite'),
  ],
];

/** A manual override by app id wins over the name rules; unmatched apps go to "other". */
export function categorize(
  app: { id: string; name: string },
  overrides: Readonly<Record<string, AppCategoryId>> = {},
): AppCategoryId {
  const override = overrides[app.id];
  if (override) return override;
  const name = app.name.normalize('NFKC').replace(/[‐‑–—-]+/g, ' ').replace(/\s+/g, ' ').trim();
  return RULES.find(([, pattern]) => pattern.test(name))?.[0] ?? OTHER_CATEGORY;
}

/** "Все" plus every non-empty category; a single category is no filter, so then only "Все". */
export function visibleCategories(apps: readonly Pick<AppDto, 'categoryId'>[]): CategoryDto[] {
  const counts = new Map<string, number>();
  for (const { categoryId } of apps) counts.set(categoryId, (counts.get(categoryId) ?? 0) + 1);
  const used = APP_CATEGORY_IDS.filter((id) => counts.has(id));
  const all = { ...ALL_CATEGORY_DTO, count: apps.length };
  if (used.length <= 1) return [all];
  return [all, ...used.map((id) => ({ ...categoryDto(id), count: counts.get(id)! }))];
}
