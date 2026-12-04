import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { AppError } from '../../lib/app-error.js';
import { ADMIN_SESSION_SECONDS, type AdminAccess } from '../../services/admin-access.js';
import { fail, ok } from '../envelope.js';
import { parseInput } from '../validation.js';

const COOKIE = '__Secure-istock-admin';
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const login = z.object({ token: z.string().regex(TOKEN) });

export interface AdminRoutesDeps {
  origin: string;
  auth: Pick<AdminAccess, 'exchange' | 'identify' | 'revoke'>;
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
}
