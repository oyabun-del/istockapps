import { MARKUP_CATEGORIES, type MarkupCategory, type PriceAudit, type PriceChange, type PriceEdit, type PriceRules } from '@istock/shared';
import type { PriceHistoryQuery, PriceRevision } from '@istock/shared';
import { AppError } from '../lib/app-error.js';

export type { PriceRevision } from '@istock/shared';

export interface PriceRevisionStore {
  latest(): Promise<PriceRevision | null>;
  insert(revision: PriceRevision): Promise<boolean>;
  history(query?: PriceHistoryQuery): Promise<PriceAudit[]>;
}

export function appPrice(rules: PriceRules, id: string): number | undefined {
  return rules['install.app.' + id] ?? rules['install.default'];
}

export function fazerMarkup(rules: PriceRules, category: MarkupCategory): number {
  return rules['fazer.category.' + category] ?? rules['fazer.default'] ?? 0;
}

function priceConflict(): AppError {
  return new AppError('INVALID_STATE', 'Цены уже изменились. Обновите действующие значения и проверьте правку.');
}

function ruleLimits(key: string): { min: number; max: number; nullable: boolean } | null {
  if (key === 'install.default' || /^install\.app\.[^\u0000-\u0020]{1,160}$/u.test(key)) {
    return { min: 1, max: 100_000_000, nullable: key !== 'install.default' };
  }
  const category = key.startsWith('fazer.category.') && MARKUP_CATEGORIES.some((item) => key === 'fazer.category.' + item);
  if (key === 'fazer.default' || category) return { min: 0, max: 10_000, nullable: category };
  return key === 'wata.markup' ? { min: 0, max: 5000, nullable: false } : null;
}

export function applyPriceEdits(current: PriceRules, edits: readonly PriceEdit[]) {
  const rules = { ...current };
  const changes: PriceChange[] = [];
  const keys = new Set<string>();
  for (const { key, value } of edits) {
    const limits = ruleLimits(key);
    if (!limits || keys.has(key) || (value === null ? !limits.nullable
      : !Number.isSafeInteger(value) || value < limits.min || value > limits.max)) {
      throw new AppError('VALIDATION_ERROR', `Недопустимое значение правила ${key}.`);
    }
    keys.add(key);
    const before = rules[key] ?? null;
    if (before === value) continue;
    if (value === null) delete rules[key];
    else rules[key] = value;
    changes.push({ key, before, after: value });
  }
  return { rules, changes };
}

export class Pricing {
  constructor(private readonly store: PriceRevisionStore, private readonly defaults: PriceRules) {}

  async current(): Promise<PriceRevision> {
    const latest = await this.store.latest();
    if (latest) return latest;
    const initial = { version: 0, rules: this.defaults, actor: null, at: new Date().toISOString(), changes: [] };
    return await this.store.insert(initial) ? initial : (await this.store.latest())!;
  }

  async draft(version: number, edits: readonly PriceEdit[]) {
    const current = await this.current();
    if (current.version !== version) throw priceConflict();
    return { current, ...applyPriceEdits(current.rules, edits) };
  }

  async publish(adminId: number, version: number, edits: readonly PriceEdit[]): Promise<PriceRevision> {
    const { current, rules, changes } = await this.draft(version, edits);
    if (!changes.length) return current;
    const revision = { version: version + 1, rules, changes, actor: String(adminId), at: new Date().toISOString() };
    if (!await this.store.insert(revision)) throw priceConflict();
    return revision;
  }

  history(query?: PriceHistoryQuery): Promise<PriceAudit[]> {
    return this.store.history(query);
  }
}
