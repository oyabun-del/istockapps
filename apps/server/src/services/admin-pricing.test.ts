import { describe, expect, it } from 'vitest';
import { silentLogger } from '../lib/logger.js';
import { BUYER, createTestContext } from '../test/fixtures.js';
import { OrderService } from './order-service.js';

describe('price publication', () => {
  it('starts with environment prices, distinguishes explicit zero from inheritance and records the actor', async () => {
    const { Pricing, appPrice, fazerMarkup } = await import('./admin-pricing.js');
    const { store, revisions } = memoryRevisions();
    const pricing = new Pricing(store, { 'install.default': 19_900, 'fazer.default': 1000, 'wata.markup': 0 });
    const initial = await pricing.current();
    expect(appPrice(initial.rules, 'other')).toBe(19_900);
    const edited = await pricing.publish(42, initial.version, [
      { key: 'install.app.tbank', value: 25_500 }, { key: 'fazer.category.roblox', value: 0 },
    ]);
    expect(appPrice(edited.rules, 'tbank')).toBe(25_500);
    expect(fazerMarkup(edited.rules, 'roblox')).toBe(0);
    const reset = await pricing.publish(42, edited.version, [{ key: 'fazer.category.roblox', value: null }]);
    expect(fazerMarkup(reset.rules, 'roblox')).toBe(1000);
    expect(revisions[1]).toMatchObject({ actor: '42', changes: [{ key: 'install.app.tbank', before: null, after: 25_500 },
      { key: 'fazer.category.roblox', before: null, after: 0 }] });
  });

  it('rejects concurrent stale publication and keeps the committed configuration across restarts', async () => {
    const { Pricing } = await import('./admin-pricing.js');
    const { store } = memoryRevisions();
    const pricing = new Pricing(store, { 'install.default': 20_000 });
    const concurrent = await Promise.allSettled([
      pricing.publish(10, 0, [{ key: 'install.default', value: 30_000 }]),
      pricing.publish(20, 0, [{ key: 'install.default', value: 40_000 }]),
    ]);
    expect(concurrent.map((item) => item.status).sort()).toEqual(['fulfilled', 'rejected']);
    const restarted = new Pricing(store, { 'install.default': 90_000 });
    expect((await restarted.current()).version).toBe(1);
    expect((await restarted.current()).rules['install.default']).toBe(30_000);
  });

  it('uses the new price at checkout and keeps the invoice raised under the previous price', async () => {
    const { Pricing, appPrice } = await import('./admin-pricing.js');
    const pricing = new Pricing(memoryRevisions().store, { 'install.default': 19_900 });
    const { repos, catalog, payments, checkout, notifications } = createTestContext();
    const orders = new OrderService({ repos, catalog, payments, checkout, notifications, logger: silentLogger,
      returnUrl: () => 'https://shop.example.test', acceptSandboxPayments: true,
      priceApps: async (apps) => {
        const { rules } = await pricing.current();
        return apps.map((app) => ({ ...app, priceKopecks: appPrice(rules, app.id)! }));
      },
    });
    const checkoutRequest = { appIds: ['sberbank'], paymentMethod: 'SBP' as const, expectedTotalKopecks: 19_900 };
    const previous = await orders.createOrder(BUYER, checkoutRequest);
    await pricing.publish(42, 0, [{ key: 'install.default', value: 25_500 }]);
    await expect(orders.createOrder(BUYER, checkoutRequest)).rejects.toMatchObject({ code: 'PRICE_CHANGED' });
    const updated = await orders.createOrder(BUYER, { ...checkoutRequest, expectedTotalKopecks: 25_500 });
    expect(updated).toMatchObject({ amountKopecks: 25_500, items: [{ priceKopecks: 25_500 }] });
    expect(await repos.orders.findById(previous.id)).toMatchObject({ amountKopecks: 19_900, paymentUrl: previous.paymentUrl,
      items: [{ priceKopecks: 19_900 }] });
  });
});

function memoryRevisions() {
  type Revision = import('./admin-pricing.js').PriceRevision;
  const revisions: Revision[] = [];
  return { revisions, store: {
    async latest() { return revisions.at(-1) ?? null; },
    async insert(revision: Revision) {
      if (revisions.some((row) => row.version === revision.version)) return false;
      revisions.push(revision);
      return true;
    },
    async history() { return revisions.slice().reverse(); },
  } };
}
