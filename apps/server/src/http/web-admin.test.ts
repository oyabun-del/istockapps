import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { createTestContext, BOT_TOKEN } from '../test/fixtures.js';
import { buildApp, type AppDeps } from './app.js';

const origin = 'https://shop.example.com';
const token = 'a'.repeat(43);
let app: FastifyInstance | undefined;

async function setup(services: Record<string, unknown> = {}) {
  const ctx = createTestContext();
  const administrators = [42];
  let unused = true;
  const sessions = new Map<string, number>();
  app = await buildApp({
    botToken: BOT_TOKEN,
    allowedOrigin: origin,
    links: { channelUrl: '', supportUrl: '' },
    seller: null,
    deliveryLimits: { installSeconds: 100, activationSeconds: 100 },
    channel: ctx.channel,
    repos: ctx.repos,
    catalog: ctx.catalog,
    paymentWebhooks: [],
    orders: ctx.orders,
    checkout: ctx.checkout,
    delivery: ctx.deliveryService,
    subscription: ctx.subscription,
    admin: {
      origin,
      ...services,
      auth: {
        async exchange(value: string) {
          if (value !== token || !unused) return null;
          unused = false;
          sessions.set(token, 42);
          return token;
        },
        async identify(value: string) {
          const id = sessions.get(value);
          return id && administrators.includes(id) ? id : null;
        },
        async revoke(value: string) { sessions.delete(value); },
      },
    },
  } as AppDeps);
  return { app, administrators };
}

afterEach(async () => { await app?.close(); });

describe('admin browser session', () => {
  it('rejects unauthenticated and Telegram Mini App requests without exposing data', async () => {
    const { app } = await setup();
    const result = await app.inject({ url: '/api/admin/session', headers: { authorization: 'tma buyer' } });
    expect(result.statusCode).toBe(401);
    expect(result.headers['cache-control']).toBe('no-store');
  });

  it('exchanges the link once and sets a protected session cookie', async () => {
    const { app } = await setup();
    const request = { method: 'POST' as const, url: '/api/admin/session', headers: { origin }, payload: { token } };
    const result = await app.inject(request);
    expect(result.statusCode).toBe(200);
    const cookie = String(result.headers['set-cookie']);
    expect(cookie).toMatch(/Path=\/api\/admin.*HttpOnly.*Secure.*SameSite=Strict/);
    const headers = { cookie: cookie.split(';')[0]! };
    expect((await app.inject({ url: '/api/admin/session', headers })).json().data).toEqual({ adminId: 42 });
    expect((await app.inject(request)).statusCode).toBe(401);
  });

  it('rejects a foreign origin, revokes sessions on logout and checks the current allowlist', async () => {
    const { app, administrators } = await setup();
    const login = { method: 'POST' as const, url: '/api/admin/session', payload: { token } };
    expect((await app.inject({ ...login, headers: { origin: 'https://unrelated.example' } })).statusCode).toBe(403);
    const response = await app.inject({ ...login, headers: { origin } });
    const cookie = String(response.headers['set-cookie']).split(';')[0]!;
    administrators.pop();
    expect((await app.inject({ url: '/api/admin/session', headers: { cookie } })).statusCode).toBe(401);
    administrators.push(42);
    expect((await app.inject({ method: 'POST', url: '/api/admin/logout', headers: { origin, cookie } })).statusCode).toBe(200);
    expect((await app.inject({ url: '/api/admin/session', headers: { cookie } })).statusCode).toBe(401);
  });
});

describe('admin orders and pricing', () => {
  it('passes validated order filters and preserves an opaque cursor', async () => {
    const calls: unknown[] = [];
    const { app } = await setup({ orders: {
      async list(query: unknown) { calls.push(query); return { orders: [], nextCursor: 'another-page' }; },
    } });
    const headers = await adminHeaders(app);
    expect((await app.inject('/api/admin/orders')).statusCode).toBe(401);
    const url = '/api/admin/orders?source=wata&payment=paid&queue=attention&q=%40buyer&limit=2';
    const result = await app.inject({ url, headers });
    expect(result.statusCode).toBe(200);
    expect(result.json().data).toEqual({ orders: [], nextCursor: 'another-page' });
    expect(calls).toEqual([expect.objectContaining({ source: 'wata', payment: 'paid', queue: 'attention', q: '@buyer', limit: 2 })]);
    expect((await app.inject({ url: '/api/admin/orders?cursor=invalid', headers })).statusCode).toBe(400);
  });

  it('keeps WATA details addressable by UUID and rejects mismatched identifier formats', async () => {
    const id = 'a4d3e645-98ea-4f71-8cee-c3ea92cfd625';
    const { app } = await setup({ orders: {
      async detail(source: string, value: string) { return { source, id: value }; },
    } });
    const headers = await adminHeaders(app);
    const result = await app.inject({ url: `/api/admin/orders/wata/${id}`, headers });
    expect(result.json().data).toEqual({ source: 'wata', id });
    expect((await app.inject({ url: '/api/admin/orders/wata/42', headers })).statusCode).toBe(400);
  });

  it('validates pricing edits and takes the audit actor from the cookie session', async () => {
    const calls: unknown[] = [];
    const { app } = await setup({ pricing: {
      async publish(...args: unknown[]) { calls.push(args); return { version: 2 }; },
    } });
    const headers = await adminHeaders(app);
    const url = '/api/admin/pricing';
    const edit = { key: 'fazer.category.roblox', value: 0 };
    const request = { method: 'POST' as const, url, headers, payload: { version: 1, edits: [edit], adminId: 99 } };
    expect((await app.inject({ ...request, payload: { version: 1, edits: [{ ...edit, value: -1 }] } })).statusCode).toBe(400);
    expect((await app.inject(request)).json().data).toEqual({ version: 2 });
    expect(calls).toEqual([[42, 1, [edit]]]);
  });
});

async function adminHeaders(app: FastifyInstance) {
  const session = await app.inject({ method: 'POST', url: '/api/admin/session', headers: { origin }, payload: { token } });
  return { origin, cookie: String(session.headers['set-cookie']).split(';')[0]! };
}
