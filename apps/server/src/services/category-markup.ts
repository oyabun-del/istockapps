import type { MarkupCategory } from '@istock/shared';

export { MARKUP_CATEGORIES, type MarkupCategory } from '@istock/shared';

export interface CategoryMarkup {
  readonly defaultBps: number;
  readonly byCategory: Readonly<Partial<Record<MarkupCategory, number>>>;
}
