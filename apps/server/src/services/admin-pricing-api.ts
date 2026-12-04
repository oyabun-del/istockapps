import type { AdminPricing, PriceAudit, PriceEdit, PriceHistoryQuery, PricePreview, PriceRevision, PriceSample } from '@istock/shared';
import { AppError } from '../lib/app-error.js';
import type { CatalogProvider } from '../providers/catalog/catalog-provider.js';
import { wataRetailPrice, type WataStars } from '../providers/wata-stars.js';
import { appPrice, fazerMarkup, type Pricing } from './admin-pricing.js';
import { fazerRetailPrice } from './digital-shop.js';

export interface AdminPricingService {
  read(): Promise<AdminPricing>;
  preview(version: number, edits: readonly PriceEdit[], sample: PriceSample): Promise<PricePreview>;
  publish(actor: number, version: number, edits: readonly PriceEdit[]): Promise<PriceRevision>;
  history(query?: PriceHistoryQuery): Promise<PriceAudit[]>;
}

export function createAdminPricing(
  pricing: Pricing, catalog: CatalogProvider | null, wata: Pick<WataStars, 'minimumKopecks'> | null,
  rates: AdminPricing['rates'],
): AdminPricingService {
  return {
    async read() {
      const current = await pricing.current();
      const apps = catalog ? await catalog.listApps({}).catch(() => null) : [];
      return { ...current, apps: apps?.map(({ id, name }) => ({ id, name })) ?? [], rates,
        enabled: { install: catalog !== null, wata: wata !== null, fazer: rates.fazerRubPerUsd !== null } };
    },
    publish: (actor, version, edits) => pricing.publish(actor, version, edits),
    history: (query) => pricing.history(query),
    async preview(version, edits, sample) {
      const { current, rules } = await pricing.draft(version, edits);
      const at = new Date().toISOString();
      if (sample.kind === 'install') {
        const before = appPrice(current.rules, sample.appId);
        const after = appPrice(rules, sample.appId);
        if (before === undefined || after === undefined) throw unavailable();
        return { before, after, base: before, limited: false, at };
      }
      if (sample.kind === 'fazer' && rates.fazerRubPerUsd !== null) {
        const rate = rates.fazerRubPerUsd;
        const base = fazerRetailPrice(sample.costUsd, rate, 0);
        if (base <= 0) throw new AppError('VALIDATION_ERROR', 'Введите положительную стоимость.');
        return { base, before: fazerRetailPrice(sample.costUsd, rate, fazerMarkup(current.rules, sample.category)),
          after: fazerRetailPrice(sample.costUsd, rate, fazerMarkup(rules, sample.category)), limited: false, at };
      }
      if (sample.kind === 'wata' && wata) {
        const minimum = await wata.minimumKopecks(sample.username.toLowerCase(), sample.count).catch(() => { throw unavailable(); });
        const before = wataRetailPrice(minimum, current.rules['wata.markup'] ?? 0);
        const after = wataRetailPrice(minimum, rules['wata.markup'] ?? 0);
        return { base: minimum.ceil().toNumber(), before: before.payable, after: after.payable,
          limited: after.limited, at: new Date().toISOString() };
      }
      throw unavailable();
    },
  };
}

function unavailable(): AppError {
  return new AppError('CATALOG_PROVIDER_ERROR', 'Котировка недоступна. Проверьте данные для примера и попробуйте ещё раз.');
}
