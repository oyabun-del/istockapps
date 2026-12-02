import { createHash } from 'node:crypto';
import { Prisma } from '@prisma/client';
import {
  exceedsOrderLimit, formatRub, MAX_ORDER_TOTAL_KOPECKS, TELEGRAM_STARS_MAX_QUANTITY,
  type DigitalCardCategoryDto, type DigitalOfferDto, type DigitalProductKind, type DigitalStarsLimitsDto,
} from '@istock/shared';
import type { OrderItem } from '../domain/models.js';
import { AppError } from '../lib/app-error.js';
import { silentLogger, type Logger } from '../lib/logger.js';
import { placeholderIcon } from '../providers/catalog/placeholder-icon.js';
import type { FazerCards, FazerPurchase } from '../providers/fazercards.js';
import { existingCardCatalog, mergeCardCatalog, type CardCategory } from './card-catalog.js';
import type { CategoryMarkup, MarkupCategory } from './category-markup.js';

const MAX_CACHE_ENTRIES = 128;
const CACHE_MS = 60_000;

export class DigitalShop {
  private readonly cache = new Map<string, { until: number; value: Promise<unknown> }>();
  private lastCardCatalog = existingCardCatalog;

  constructor(
    private readonly api: Pick<FazerCards, 'cardCategories' | 'cards' | 'games' | 'editions' | 'rubRate' | 'canRefill'>,
    private readonly rubPerDollar: number,
    private readonly markup: number | Pick<CategoryMarkup, 'get'>,
    readonly kinds: readonly DigitalProductKind[] = ['card', 'topup', 'gift'],
    private readonly rateForStars?: FazerCards['starsRate'],
    private readonly logger: Logger = silentLogger,
  ) {}

  async categories(): Promise<DigitalCardCategoryDto[]> {
    if (!this.kinds.includes('card')) return [];
    return [...(await this.cardCatalog()).values()].map(({ id, name, section, regionCode }) => ({
      id, name, section, regionCode,
    }));
  }

  async cards(category: string): Promise<DigitalOfferDto[]> {
    this.requireKind('card');
    const { markup } = await this.cardCategory(category);
    const offers = await this.cached(`card:${category}`, () => this.api.cards(category));
    return this.priceCards(offers, await this.markupFor(markup));
  }

  async games() {
    this.requireKind('gift');
    return this.cached('games', () => this.api.games());
  }

  async editions(appId: number) {
    this.requireKind('gift');
    const offers = await this.cached(`game:${appId}`, () => this.api.editions(appId));
    return this.priceEditions(offers, await this.markupFor('steam_gift'));
  }

  async starsLimits(): Promise<DigitalStarsLimitsDto> {
    this.requireKind('stars');
    return this.cached('stars-limits', async () => {
      const { min_amount, max_amount } = await this.starsTerms();
      const maxQuantity = Math.min(max_amount, TELEGRAM_STARS_MAX_QUANTITY);
      if (min_amount > maxQuantity) throw this.unavailable();
      return { minQuantity: min_amount, maxQuantity };
    });
  }

  async quote(purchase: FazerPurchase): Promise<OrderItem> {
    this.requireKind(purchase.kind);
    let name: string;
    let priceKopecks: number;
    switch (purchase.kind) {
      case 'card': {
        const { name: title, markup } = await this.cardCategory(purchase.categoryId);
        const offers = await this.api.cards(purchase.categoryId);
        const offer = this.priceCards(offers, await this.markupFor(markup)).find(({ id }) => id === purchase.cardId);
        if (!offer) throw this.unavailable();
        name = `${title} · ${offer.name}`;
        priceKopecks = offer.priceKopecks;
        break;
      }
      case 'gift': {
        const offers = await this.api.editions(purchase.appId);
        const edition = this.priceEditions(offers, await this.markupFor('steam_gift')).find(({ subId }) => subId === purchase.subId);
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
        priceKopecks = this.retailPrice(cost, await this.markupFor('steam_topup'));
        if (exceedsOrderLimit(priceKopecks)) {
          throw new AppError('ORDER_AMOUNT_TOO_LARGE',
            `С учётом комиссии к оплате ${formatRub(priceKopecks)}. Лимит заказа — ${formatRub(MAX_ORDER_TOTAL_KOPECKS)}. Уменьшите сумму зачисления.`);
        }
        break;
      }
      case 'stars': {
        const terms = await this.starsTerms();
        if (purchase.quantity < terms.min_amount || purchase.quantity > terms.max_amount) {
          throw new AppError('VALIDATION_ERROR', `Допустимое количество Stars — от ${terms.min_amount} до ${terms.max_amount}.`);
        }
        name = `Telegram Stars · ${purchase.quantity} ⭐`;
        priceKopecks = this.retailPrice(
          new Prisma.Decimal(terms.price_per_star).mul(purchase.quantity), await this.markupFor('telegram_stars'),
        );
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

  private starsTerms() {
    if (!this.rateForStars) throw this.unavailable();
    return this.rateForStars();
  }

  private cardCatalog(): Promise<ReadonlyMap<string, CardCategory>> {
    return this.cached('card-catalog', async () => {
      try {
        this.lastCardCatalog = mergeCardCatalog(await this.api.cardCategories());
      } catch (error) {
        this.logger.warn({ err: error }, 'Failed to refresh the FazerCards catalog');
      }
      return this.lastCardCatalog;
    });
  }

  private async cardCategory(id: string): Promise<CardCategory> {
    const category = existingCardCatalog.get(id) ?? (await this.cardCatalog()).get(id);
    if (!category) throw this.unavailable();
    return category;
  }

  private async markupFor(category: MarkupCategory): Promise<number> {
    return typeof this.markup === 'number' ? this.markup : (await this.markup.get(category)).bps;
  }

  private priceCards(offers: Awaited<ReturnType<FazerCards['cards']>>, markupBps: number): DigitalOfferDto[] {
    return offers.flatMap((card) => {
      const priceKopecks = this.retailPrice(card.price_usd, markupBps);
      return this.sellable(priceKopecks) ? [{ id: card.card_id, name: card.name, priceKopecks }] : [];
    });
  }

  private priceEditions(offers: Awaited<ReturnType<FazerCards['editions']>>, markupBps: number) {
    return offers.flatMap((offer) => {
      const regions = offer.regions.flatMap(({ region, price }) => {
        const priceKopecks = this.retailPrice(price, markupBps);
        return this.sellable(priceKopecks) ? [{ region, priceKopecks }] : [];
      });
      return regions.length ? [{ subId: offer.sub_id, name: offer.name, regions }] : [];
    });
  }

  private retailPrice(usd: string | Prisma.Decimal, markupBps: number): number {
    return new Prisma.Decimal(usd).mul(this.rubPerDollar).mul(10_000 + markupBps).div(100).ceil().toNumber();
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
