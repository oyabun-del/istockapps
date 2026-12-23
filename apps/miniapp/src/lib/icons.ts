/**
 * Every Material Symbols glyph the app renders. The font is requested with only these
 * glyphs (`icon_names`), which shrinks it from ~4 MB to a few KB, so an icon missing
 * here would render as plain text: `IconName` makes that a type error.
 */
export const ICON_NAMES = [
  'account_balance',
  'add_shopping_cart',
  'apps',
  'arrow_back',
  'auto_awesome',
  'auto_fix_high',
  'autorenew',
  'block',
  'business_center',
  'campaign',
  'cancel',
  'check',
  'check_circle',
  'chevron_right',
  'close',
  'content_copy',
  'credit_card',
  'currency_bitcoin',
  'currency_exchange',
  'description',
  'directions_car',
  'download',
  'download_done',
  'download_for_offline',
  'error',
  'expand_more',
  'forum',
  'grid_view',
  'health_and_safety',
  'help',
  'hourglass_top',
  'info',
  'key',
  'lock',
  'mail',
  'map',
  'menu_book',
  'monitoring',
  'movie',
  'music_note',
  'open_in_new',
  'person',
  'public',
  'qr_code_2',
  'radio_button_checked',
  'radio_button_unchecked',
  'refresh',
  'report',
  'schedule',
  'search',
  'search_off',
  'sell',
  'send',
  'settings',
  'shield_person',
  'shopping_cart',
  'sms',
  'sports_esports',
  'subdirectory_arrow_right',
  'support_agent',
  'task_alt',
  'timer_off',
  'touch_app',
  'undo',
  'verified',
  'verified_user',
  'visibility',
  'visibility_off',
  'vpn_lock',
  'warning',
  'zoom_in',
] as const;

export type IconName = (typeof ICON_NAMES)[number];

/** Shown for category icons from the catalog API that are not in the subset. */
export const FALLBACK_ICON: IconName = 'grid_view';

const ICON_SET: ReadonlySet<string> = new Set(ICON_NAMES);
const ICON_NAMES_PLACEHOLDER = '%MATERIAL_SYMBOLS%';

export function isIconName(value: string): value is IconName {
  return ICON_SET.has(value);
}

/** Icon names coming from the server are not checked at compile time. */
export function toIconName(value: string): IconName {
  return isIconName(value) ? value : FALLBACK_ICON;
}

/** Google Fonts requires `icon_names` to be sorted alphabetically. */
export function iconFontNames(): string {
  return [...ICON_SET].sort().join(',');
}

/** Used by the Vite build to fill the font URL in index.html. */
export function injectIconNames(html: string): string {
  return html.replaceAll(ICON_NAMES_PLACEHOLDER, iconFontNames());
}
