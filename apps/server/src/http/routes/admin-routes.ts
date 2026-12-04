import { ADMIN_FULFILLMENT_STATES, ADMIN_ORDER_SOURCES, ADMIN_PAYMENT_STATES, MARKUP_CATEGORIES } from '@istock/shared';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { AppError } from '../../lib/app-error.js';
import { ADMIN_SESSION_SECONDS, type AdminAccess } from '../../services/admin-access.js';
import { isNumericOrderId, isWataOrderId, readOrderCursor, type AdminOrders } from '../../services/admin-orders.js';
import type { AdminPricingService } from '../../services/admin-pricing-api.js';
import { fail, ok } from '../envelope.js';
import { parseInput } from '../validation.js';

const COOKIE = '__Secure-istock-admin';
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const login = z.object({ token: z.string().regex(TOKEN) });
const orderFilters = z.object({
  q: z.string().trim().min(1).max(120).optional(),
  source: z.enum(ADMIN_ORDER_SOURCES).optional(),
  payment: z.enum(ADMIN_PAYMENT_STATES).optional(),
  fulfillment: z.enum(ADMIN_FULFILLMENT_STATES).optional(),
  from: z.iso.datetime().optional(), to: z.iso.datetime().optional(),
  queue: z.enum(['all', 'active', 'attention', 'error']).default('all'),
  sandbox: z.enum(['live', 'test', 'all']).default('live'),
  cursor: z.string().regex(/^[A-Za-z0-9_-]+$/).max(240).transform(readOrderCursor).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(40),
}).refine(({ from, to }) => !from || !to || new Date(from) < new Date(to), 'Проверьте даты периода.');
const orderPath = z.object({ source: z.enum(ADMIN_ORDER_SOURCES), id: z.string() })
  .refine(({ source, id }) => source === 'wata' ? isWataOrderId(id) : isNumericOrderId(id), 'Некорректный номер заказа.');
const priceDraft = z.object({
  version: z.number().int().min(0).max(2_147_483_646),
  edits: z.array(z.object({ key: z.string().min(1).max(180), value: z.number().int().min(0).max(100_000_000).nullable() })).max(250),
});
const pricingPreview = priceDraft.extend({ sample: z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('install'), appId: z.string().min(1).max(160) }),
  z.object({ kind: z.literal('fazer'), category: z.enum(MARKUP_CATEGORIES), costUsd: z.string().regex(/^\d{1,6}(\.\d{1,6})?$/) }),
  z.object({ kind: z.literal('wata'), username: z.string().regex(/^@?[A-Za-z0-9_]{5,32}$/).transform((value) => value.replace(/^@/, '')),
    count: z.number().int().min(50).max(50_000) }),
]) });
const auditQuery = z.object({ before: z.coerce.number().int().positive().max(2_147_483_647).optional(),
  key: z.string().min(1).max(180).optional(), from: z.iso.datetime().optional() });

export interface AdminRoutesDeps {
  origin: string;
  auth: Pick<AdminAccess, 'exchange' | 'identify' | 'revoke'>;
  orders?: AdminOrders;
  pricing?: AdminPricingService;
}

function cookieToken(request: FastifyRequest): string | null {
  const cookies = request.headers.cookie?.split(';') ?? [];
  const value = cookies.find((cookie) => cookie.trimStart().startsWith(COOKIE + '='))?.trim().slice(COOKIE.length + 1);
  return value && TOKEN.test(value) ? value : null;
}

function sessionCookie(reply: FastifyReply, token: string, maxAge: number): void {
  reply.header('set-cookie', `${COOKIE}=${token}; Path=/api/admin; HttpOnly; Secure; SameSite=Strict; Max-Age=${maxAge}`);
}

function unauthorized(): AppError {
  return new AppError('UNAUTHORIZED', 'Откройте свежую ссылку из команды /admin в боте.');
}

export async function registerAdminRoutes(app: FastifyInstance, deps: AdminRoutesDeps): Promise<void> {
  app.addHook('onRequest', async (request, reply) => {
    reply.header('cache-control', 'no-store');
    if (request.method !== 'GET' && request.headers.origin !== deps.origin) {
      return reply.code(403).send(fail('UNAUTHORIZED', 'Запрос должен исходить из админки.'));
    }
  });

  const adminId = async (request: FastifyRequest): Promise<number> => {
    const token = cookieToken(request);
    const id = token ? await deps.auth.identify(token) : null;
    if (id === null) throw unauthorized();
    return id;
  };

  app.post('/session', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (request, reply) => {
    const { token } = parseInput(login, request.body);
    const session = await deps.auth.exchange(token);
    if (!session) throw unauthorized();
    sessionCookie(reply, session, ADMIN_SESSION_SECONDS);
    return ok({ signedIn: true });
  });
  app.get('/session', async (request) => ok({ adminId: await adminId(request) }));
  app.post('/logout', async (request, reply) => {
    const token = cookieToken(request);
    if (token) await deps.auth.revoke(token);
    sessionCookie(reply, '', 0);
    return ok({ signedOut: true });
  });

  const { orders, pricing } = deps;
  if (orders) {
    app.get('/orders', async (request) => {
      await adminId(request);
      return ok(await orders.list(parseInput(orderFilters, request.query)));
    });
    app.get('/orders/:source/:id', async (request) => {
      await adminId(request);
      const { source, id } = parseInput(orderPath, request.params);
      const order = await orders.detail(source, id);
      if (!order) throw new AppError('NOT_FOUND', 'Заказ не найден.');
      return ok(order);
    });
  }
  if (pricing) {
    app.get('/pricing', async (request) => {
      await adminId(request);
      return ok(await pricing.read());
    });
    app.get('/pricing/history', async (request) => {
      await adminId(request);
      return ok(await pricing.history(parseInput(auditQuery, request.query)));
    });
    app.post('/pricing', async (request) => {
      const actor = await adminId(request);
      const { version, edits } = parseInput(priceDraft, request.body);
      return ok(await pricing.publish(actor, version, edits));
    });
    app.post('/pricing/preview', async (request) => {
      await adminId(request);
      const { version, edits, sample } = parseInput(pricingPreview, request.body);
      return ok(await pricing.preview(version, edits, sample));
    });
  }
}
