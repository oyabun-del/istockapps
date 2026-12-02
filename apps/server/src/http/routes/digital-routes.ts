import {
  DIGITAL_PAYMENT_METHOD, formatRub, MAX_ORDER_TOTAL_KOPECKS, STEAM_AMOUNT_PATTERN, STEAM_GIFT_SEARCH_MAX_LENGTH, STEAM_INVITE_PATTERN,
  STEAM_LOGIN_PATTERN, STEAM_TOPUP_MAX_RUB, STEAM_TOPUP_MIN_RUB,
  TELEGRAM_STARS_MAX_QUANTITY, TELEGRAM_STARS_USERNAME_PATTERN,
  type DigitalPaymentMethodDto,
} from '@istock/shared';
import { orderIdParamSchema } from '@istock/shared/schemas';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { AppError } from '../../lib/app-error.js';
import { fazerSku as sku } from '../../providers/fazercards.js';
import type { Repositories } from '../../repositories/repositories.js';
import type { DigitalShop } from '../../services/digital-shop.js';
import { getOwnedOrder } from '../../services/order-access.js';
import type { OrderService } from '../../services/order-service.js';
import { requireUser } from '../auth.js';
import { toOrderDto } from '../dto.js';
import { ok } from '../envelope.js';
import { parseInput } from '../validation.js';

const steamId = z.number().int().positive().max(4_294_967_295);
const purchase = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('card'), categoryId: sku, cardId: sku }),
  z.object({
    kind: z.literal('stars'),
    username: z.string().trim().regex(TELEGRAM_STARS_USERNAME_PATTERN).transform((value) => `@${value.replace(/^@/, '').toLowerCase()}`),
    quantity: z.number().int().positive().max(TELEGRAM_STARS_MAX_QUANTITY),
  }),
  z.object({
    kind: z.literal('topup'),
    steamLogin: z.string().trim().min(1).max(64).regex(STEAM_LOGIN_PATTERN),
    amount: z.string().regex(STEAM_AMOUNT_PATTERN)
      .refine((value) => Number(value) >= STEAM_TOPUP_MIN_RUB && Number(value) <= STEAM_TOPUP_MAX_RUB,
        `Допустимая сумма от ${formatRub(STEAM_TOPUP_MIN_RUB * 100)} до ${formatRub(STEAM_TOPUP_MAX_RUB * 100)}`)
      .transform((value) => Number(value).toFixed(2)),
  }),
  z.object({
    kind: z.literal('gift'), appId: steamId, subId: steamId,
    region: z.string().regex(/^[A-Z]{2,8}$/),
    inviteUrl: z.string().trim().max(200).regex(STEAM_INVITE_PATTERN),
  }),
]);
const quoteInput = z.object({ purchase });
const checkoutInput = z.object({
  purchase,
  expectedTotalKopecks: z.number().int().positive().max(MAX_ORDER_TOTAL_KOPECKS),
  paymentMethod: z.literal(DIGITAL_PAYMENT_METHOD),
});
const limitPerBuyer = {
  max: 10, timeWindow: '1 minute', hook: 'preHandler' as const,
  keyGenerator: (request: FastifyRequest) => String(request.tgUser?.id ?? request.ip),
};
const limited = { config: { rateLimit: limitPerBuyer } };

export interface DigitalRoutesDeps {
  shop?: DigitalShop;
  readCodes(ref: string): Promise<string[]>;
}

function requireDigital(digital?: DigitalRoutesDeps): DigitalRoutesDeps {
  if (!digital) throw new AppError('NOT_FOUND', 'Цифровые товары сейчас недоступны.');
  return digital;
}

function requireShop(digital?: DigitalRoutesDeps): DigitalShop {
  if (!digital?.shop) throw new AppError('NOT_FOUND', 'Цифровые товары сейчас недоступны.');
  return digital.shop;
}

async function providerCall<T>(call: () => Promise<T>): Promise<T> {
  try {
    return await call();
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError('CATALOG_PROVIDER_ERROR', 'FazerCards временно недоступен. Попробуйте позже.');
  }
}

export function registerDigitalRoutes(app: FastifyInstance, deps: {
  digital?: DigitalRoutesDeps; orders: OrderService; repos: Repositories;
}): void {
  const { digital } = deps;
  app.get('/digital', async () => ok({
    enabled: Boolean(digital?.shop?.kinds.length), kinds: digital?.shop?.kinds ?? [], categories: await digital?.shop?.categories() ?? [],
  }));
  app.get('/digital/payment-methods', async (_request, reply) => {
    const methods = await deps.orders.listDigitalPaymentMethods();
    const dto: DigitalPaymentMethodDto[] = methods.map((method) => ({ method }));
    reply.header('cache-control', 'no-store');
    return ok(dto);
  });
  app.get('/digital/stars/limits', limited, async () => ok(await providerCall(() => requireShop(digital).starsLimits())));
  app.get('/digital/cards/:category', limited, async (request) => {
    const { category } = parseInput(z.object({ category: sku }), request.params);
    return ok(await providerCall(() => requireShop(digital).cards(category)));
  });
  app.get('/digital/games', { config: { rateLimit: { ...limitPerBuyer, max: 60 } } }, async (request) => {
    const { q } = parseInput(z.object({ q: z.string().max(STEAM_GIFT_SEARCH_MAX_LENGTH).optional() }), request.query);
    return ok(await providerCall(() => requireShop(digital).games(q)));
  });
  app.get('/digital/games/:appId', limited, async (request) => {
    const { appId } = parseInput(z.object({ appId: z.coerce.number().pipe(steamId) }), request.params);
    return ok(await providerCall(() => requireShop(digital).editions(appId)));
  });
  app.post('/digital/quote', limited, async (request, reply) => {
    const input = parseInput(quoteInput, request.body);
    const item = await providerCall(() => requireShop(digital).quote(input.purchase));
    reply.header('cache-control', 'no-store');
    return ok({ name: item.appName, priceKopecks: item.priceKopecks });
  });
  app.post('/digital/orders', limited, async (request) => {
    const input = parseInput(checkoutInput, request.body);
    const item = await providerCall(() => requireShop(digital).quote(input.purchase));
    return ok(toOrderDto(await deps.orders.createDigitalOrder(
      requireUser(request), input.purchase, item, input.paymentMethod, input.expectedTotalKopecks,
    )));
  });
  app.get('/digital/orders/:id/codes', limited, async (request, reply) => {
    reply.header('cache-control', 'no-store');
    const { id } = parseInput(orderIdParamSchema, request.params);
    const order = await getOwnedOrder(deps.repos.orders, requireUser(request).id, id);
    if (order.digitalRequest?.kind !== 'card' || order.status !== 'completed' || !order.digitalRef || order.isSandbox) {
      throw new AppError('INVALID_STATE', 'Код пока недоступен.');
    }
    const codes = await requireDigital(digital).readCodes(order.digitalRef).catch(() => {
      throw new AppError('DELIVERY_PROVIDER_ERROR', 'Не удалось получить код. Попробуйте позже.');
    });
    if (!codes.length) throw new AppError('DELIVERY_PROVIDER_ERROR', 'Код временно недоступен. Напишите в поддержку.');
    return ok({ codes });
  });
}
