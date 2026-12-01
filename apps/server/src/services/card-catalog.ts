import type { DigitalCardCategoryDto } from '@istock/shared';
import { fazerSku } from '../providers/fazercards.js';
import type { MarkupCategory } from './category-markup.js';

export type CardCategory = DigitalCardCategoryDto & { markup: MarkupCategory };

const existingCategories: CardCategory[] = [
  { id: 'roblox_ru', name: 'Roblox (RU)', section: 'roblox', regionCode: 'RU', markup: 'roblox' },
  { id: 'roblox_us', name: 'Roblox (US)', section: 'roblox', regionCode: 'US', markup: 'roblox' },
  { id: 'app_store_itunes_us', name: 'App Store & iTunes (US)', section: 'app-store', regionCode: 'US', markup: 'apple' },
  { id: 'playstation_us', name: 'PlayStation (US)', section: 'playstation', regionCode: 'US', markup: 'playstation' },
  { id: 'playstation_tr', name: 'PlayStation (TR)', section: 'playstation', regionCode: 'TR', markup: 'playstation' },
  { id: 'pubg_mobile', name: 'PUBG Mobile', section: 'pubg', markup: 'pubg_mobile' },
  { id: 'pubg_battlegrounds_global', name: 'PUBG: BATTLEGROUNDS (Global)', section: 'pubg', regionCode: 'GLOBAL', markup: 'pubg_battlegrounds' },
];

export const existingCardCatalog: ReadonlyMap<string, CardCategory> = new Map(
  existingCategories.map((entry) => [entry.id, entry]),
);

const APPLE = /^(?:apple|app\s*store(?:\s+(?:and\s+)?itunes)?|itunes)\b/;
const PLAYSTATION = /^(?:play\s*station|psn)(?=\s|store\b|$)/;
const CARD_WORDS = /^(?:(?:gift\s*cards?|cards?|network|app store|store|wallet|codes?|itunes|plus(?:\s+(?:essential|extra|premium|deluxe))?)\b\s*)+/;
// These catalog names give the local denomination instead of a country.
const DENOMINATION_CATEGORIES = new Map([
  ['playstation_gift_card_inr', 'IN'],
  ['playstation_gift_card_pln', 'PL'],
]);
const REGION_ALIASES = new Map([
  ['uk', 'GB'], ['great britain', 'GB'], ['united kingdom', 'GB'],
  ['usa', 'US'], ['united states of america', 'US'],
  ['uae', 'AE'], ['ksa', 'SA'], ['kingdom of saudi arabia', 'SA'],
  ['turkey', 'TR'], ['russian federation', 'RU'],
  ['global', 'GLOBAL'], ['worldwide', 'GLOBAL'], ['ww', 'GLOBAL'],
  ['europe', 'EU'], ['eu', 'EU'], ['cis', 'CIS'], ['mena', 'MENA'], ['latam', 'LATAM'],
]);

function normalize(value: string) {
  return value.replace(/[®™]/g, ' ').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

const englishRegions = new Intl.DisplayNames('en', { type: 'region', fallback: 'none' });
const russianRegions = new Intl.DisplayNames('ru', { type: 'region', fallback: 'none' });
const countryCodes = new Map<string, string>();
for (const first of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ') {
  for (const second of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ') {
    const code = first + second;
    if (['EU', 'QO', 'UN', 'ZZ'].includes(code)) continue;
    const en = englishRegions.of(code);
    if (!en) continue;
    const canonical = REGION_ALIASES.get(code.toLowerCase()) ?? code;
    countryCodes.set(code.toLowerCase(), canonical);
    countryCodes.set(normalize(en), canonical);
    const ru = russianRegions.of(code);
    if (ru) countryCodes.set(normalize(ru), canonical);
  }
}

function regionAfterBrand(name: string, brand: RegExp) {
  if (!brand.test(name)) return undefined;
  const region = name.replace(brand, '').trim()
    .replace(CARD_WORDS, '').replace(/(?:^|\s)v\d+$/, '').trim();
  const code = REGION_ALIASES.get(region) ?? countryCodes.get(region);
  if (code) return code;

  const nameAndCode = /^(.*?) ([a-z]{2,3})$/.exec(region);
  if (!nameAndCode) return undefined;
  const [, label = '', suffix = ''] = nameAndCode;
  const named = REGION_ALIASES.get(label) ?? countryCodes.get(label);
  const abbreviated = REGION_ALIASES.get(suffix) ?? countryCodes.get(suffix);
  return named === abbreviated ? named : undefined;
}

export function mergeCardCatalog(entries: readonly { category_id: string; name: string }[]) {
  const catalog = new Map(existingCardCatalog);
  for (const { category_id: id, name } of entries) {
    if (catalog.has(id) || !fazerSku.safeParse(id).success) continue;

    const text = normalize(name);
    const sku = normalize(id).replace(/\s+\d+$/, '');
    const apple = APPLE.test(text);
    const brand = apple ? APPLE : PLAYSTATION;
    if (!brand.test(text) || (apple && /^apple (?:music|tv)\b/.test(text))) continue;

    const namedRegion = regionAfterBrand(text, brand);
    const skuRegion = regionAfterBrand(sku, brand) ?? DENOMINATION_CATEGORIES.get(id);
    if (namedRegion && skuRegion && namedRegion !== skuRegion) continue;
    const regionCode = namedRegion ?? skuRegion;
    if (!regionCode) continue;

    catalog.set(id, {
      id, name, regionCode,
      section: apple ? 'app-store' : 'playstation',
      markup: apple ? 'apple' : 'playstation',
    });
  }
  return catalog;
}
