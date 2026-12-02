export const MARKUP_CATEGORIES = [
  'steam_topup', 'steam_gift', 'playstation', 'roblox',
  'pubg_mobile', 'pubg_battlegrounds', 'apple', 'telegram_stars',
] as const;

export type MarkupCategory = (typeof MARKUP_CATEGORIES)[number];

export interface CategoryMarkup {
  readonly defaultBps: number;
  readonly byCategory: Readonly<Partial<Record<MarkupCategory, number>>>;
}
