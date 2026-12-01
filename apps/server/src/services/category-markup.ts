import type { SettingRepository } from '../repositories/repositories.js';

export const MARKUP_CATEGORIES = {
  steam_topup: 'Пополнение Steam',
  steam_gift: 'Игры Steam в подарок',
  playstation: 'PlayStation',
  roblox: 'Roblox',
  pubg_mobile: 'PUBG Mobile',
  pubg_battlegrounds: 'PUBG: BATTLEGROUNDS',
  apple: 'App Store & iTunes',
  telegram_stars: 'Telegram Stars',
} as const;
export type MarkupCategory = keyof typeof MARKUP_CATEGORIES;

const INHERIT = 'default';
const MAX_BPS = 10_000;

export function isMarkupCategory(value: string): value is MarkupCategory {
  return Object.hasOwn(MARKUP_CATEGORIES, value);
}

export function parseMarkupPercent(input: string): number | null {
  const match = /^(\d{1,3})(?:[,.](\d{1,2}))?\s*%?$/.exec(input.trim());
  if (!match) return null;
  const bps = Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'));
  return bps <= MAX_BPS ? bps : null;
}

export class CategoryMarkup {
  constructor(
    private readonly settings: Pick<SettingRepository, 'get' | 'compareAndSet'>,
    readonly defaultBps: number,
  ) {}

  async get(category: MarkupCategory): Promise<{ bps: number; inherited: boolean; version: string | null }> {
    const version = await this.settings.get(`fazer.markup.${category}`);
    const inherited = version === null || version === INHERIT;
    return { bps: inherited ? this.defaultBps : Number(version), inherited, version };
  }

  save(category: MarkupCategory, version: string | null, bps: number | null): Promise<boolean> {
    if (bps !== null && (!Number.isInteger(bps) || bps < 0 || bps > MAX_BPS)) {
      throw new RangeError('Invalid markup rate');
    }
    return this.settings.compareAndSet(`fazer.markup.${category}`, version, bps === null ? INHERIT : String(bps));
  }
}
