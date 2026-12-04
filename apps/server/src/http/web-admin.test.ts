import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { createTestContext, BOT_TOKEN } from '../test/fixtures.js';
import { buildApp, type AppDeps } from './app.js';

const origin = 'https://shop.example.com';
const token = 'a'.repeat(43);
let app: FastifyInstance | undefined;

async function setup() {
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
