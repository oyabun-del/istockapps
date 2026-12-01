import { createHash } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { MAX_ORDER_TOTAL_KOPECKS, type DigitalOfferDto, type DigitalProductKind } from '@istock/shared';
import type { OrderItem } from '../domain/models.js';
import { AppError } from '../lib/app-error.js';
import { placeholderIcon } from '../providers/catalog/placeholder-icon.js';
import type { FazerCards, FazerPurchase } from '../providers/fazercards.js';

const CATEGORIES: Record<string, string> = {
  roblox_ru: 'Roblox (RU)',
  roblox_us: 'Roblox (US)',
  app_store_itunes_us: 'App Store & iTunes (US)',
  playstation_us: 'PlayStation (US)',
  playstation_tr: 'PlayStation (TR)',
  pubg_mobile: 'PUBG Mobile',
  pubg_battlegrounds_global: 'PUBG: BATTLEGROUNDS (Global)',
};
const MAX_CACHE_ENTRIES = 128;
const CACHE_MS = 60_000;

export class DigitalShop {
  private readonly cache = new Map<string, { until: number; value: Promise<unknown> }>();

  constructor(
    private readonly api: Pick<FazerCards, 'cards' | 'games' | 'editions' | 'rubRate' | 'canRefill'>,
    private readonly rubPerDollar: number,
    private readonly markupBps: number,
    readonly kinds: readonly DigitalProductKind[] = ['card', 'topup', 'gift'],
    private readonly rateForStars?: FazerCards['starsRate'],
  ) {}

  categories() {
    return this.kinds.includes('card') ? Object.entries(CATEGORIES).map(([id, name]) => ({ id, name })) : [];
  }

  async cards(category: string): Promise<DigitalOfferDto[]> {
    this.requireKind('card');
    if (!Object.hasOwn(CATEGORIES, category)) throw this.unavailable();
    return this.cached(`card:${category}`, () => this.loadCards(category));
  }

  async games() {
    this.requireKind('gift');
    return this.cached('games', () => this.api.games());
  }

  async editions(appId: number) {
    this.requireKind('gift');
    return this.cached(`game:${appId}`, () => this.loadEditions(appId));
  }

  async quote(purchase: FazerPurchase): Promise<OrderItem> {
    this.requireKind(purchase.kind);
    let name: string;
    let priceKopecks: number;
    switch (purchase.kind) {
      case 'card': {
        if (!Object.hasOwn(CATEGORIES, purchase.categoryId)) throw this.unavailable();
        const offer = (await this.loadCards(purchase.categoryId)).find(({ id }) => id === purchase.cardId);
        if (!offer) throw this.unavailable();
        name = `${CATEGORIES[purchase.categoryId]} · ${offer.name}`;
        priceKopecks = offer.priceKopecks;
        break;
      }
      case 'gift': {
        const edition = (await this.loadEditions(purchase.appId)).find(({ subId }) => subId === purchase.subId);
        const price = edition?.regions.find(({ region }) => region === purchase.region);
        if (!edition || !price) throw this.unavailable();
        name = `${edition.name} · Steam Gift (${purchase.region})`;
        priceKopecks = price.priceKopecks;
        break;
      }
      case 'topup': {
        if (!await this.api.canRefill(purchase.steamLogin)) {
          throw new AppError('VALIDATION_ERROR', 'FazerCards не может пополнить этот логин Steam. Проверьте его и регион аккаунта.');
        }
        name = `Пополнение Steam · ${purchase.amount} ₽`;
        const cost = new Prisma.Decimal(purchase.amount).div(await this.api.rubRate());
        priceKopecks = this.retailPrice(cost);
        break;
      }
      case 'stars': {
        if (!this.rateForStars) throw this.unavailable();
        const terms = await this.rateForStars();
        if (purchase.quantity < terms.min_amount || purchase.quantity > terms.max_amount) {
          throw new AppError('VALIDATION_ERROR', `Допустимое количество Stars — от ${terms.min_amount} до ${terms.max_amount}.`);
        }
        name = `Telegram Stars · ${purchase.quantity} ⭐`;
        priceKopecks = this.retailPrice(new Prisma.Decimal(terms.price_per_star).mul(purchase.quantity));
        if (!this.sellable(priceKopecks)) throw this.unavailable();
        break;
      }
    }

    return {
      appId: `digital-${createHash('sha256').update(JSON.stringify(purchase)).digest('hex')}`,
      appName: name,
      appIconUrl: placeholderIcon(purchase.kind === 'card' ? 'GC' : 'S'),
      priceKopecks,
      discountKopecks: 0,
    };
  }

  private async loadCards(category: string): Promise<DigitalOfferDto[]> {
    const offers = await this.api.cards(category);
    return offers.flatMap((card) => {
      const priceKopecks = this.retailPrice(card.price_usd);
      return this.sellable(priceKopecks) ? [{ id: card.card_id, name: card.name, priceKopecks }] : [];
    });
  }

  private async loadEditions(appId: number) {
    return (await this.api.editions(appId)).flatMap((offer) => {
      const regions = offer.regions.flatMap(({ region, price }) => {
        const priceKopecks = this.retailPrice(price);
        return this.sellable(priceKopecks) ? [{ region, priceKopecks }] : [];
      });
      return regions.length ? [{ subId: offer.sub_id, name: offer.name, regions }] : [];
    });
  }

  private retailPrice(usd: string | Prisma.Decimal): number {
    return new Prisma.Decimal(usd).mul(this.rubPerDollar).mul(10_000 + this.markupBps).div(100).ceil().toNumber();
  }

  private sellable(price: number): boolean {
    return Number.isSafeInteger(price) && price > 0 && price <= MAX_ORDER_TOTAL_KOPECKS;
  }

  private unavailable(): AppError {
    return new AppError('NOT_FOUND', 'Это предложение сейчас недоступно.');
  }

  private requireKind(kind: DigitalProductKind): void {
    if (!this.kinds.includes(kind)) throw this.unavailable();
  }

  private cached<T>(key: string, load: () => Promise<T>): Promise<T> {
    const saved = this.cache.get(key);
    if (saved && saved.until > Date.now()) return saved.value as Promise<T>;
    this.cache.delete(key);
    if (this.cache.size >= MAX_CACHE_ENTRIES) this.cache.delete(this.cache.keys().next().value!);
    const value = load().catch((error: unknown) => {
      if (this.cache.get(key)?.value === value) this.cache.delete(key);
      throw error;
    });
    this.cache.set(key, { until: Date.now() + CACHE_MS, value });
    return value;
  }
}
