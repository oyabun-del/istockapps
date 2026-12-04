import { createHash, randomUUID } from 'node:crypto';
import { formatRub, MAX_ORDER_TOTAL_KOPECKS, TELEGRAM_STARS_USERNAME_PATTERN } from '@istock/shared';
import type { WataStarsOrder } from '@prisma/client';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { AppError } from '../../lib/app-error.js';
import { escapeHtml } from '../../lib/html.js';
import type { WataStars } from '../../providers/wata-stars.js';
import type { WataStore } from '../../services/wata-store.js';
import { parseInput } from '../validation.js';

const selection = z.object({
  username: z.string().trim().regex(TELEGRAM_STARS_USERNAME_PATTERN).transform((v) => v.replace(/^@/, '').toLowerCase()),
  count: z.coerce.number().int().min(50).max(50_000),
});
const checkout = selection.extend({ checkoutId: z.uuid(), amountKopecks: z.coerce.number().int().positive().max(MAX_ORDER_TOTAL_KOPECKS) });
const receipt = z.object({ id: z.uuid() });
const writeLimit = { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } };
const labels: Record<string, string> = {
  Creating: 'Проверяем создание счёта', Uncertain: 'Сверяем счёт с WATA', Pending: 'Ожидает оплаты', Review: 'Оплата на проверке',
  Paid: 'Оплачено, Stars зачисляются', Success: 'Stars зачислены', Fail: 'Ошибка заказа', Refunded: 'Платёж возвращён',
};

function session(request: FastifyRequest) {
  const raw = /(?:^|;\s*)stars_session=([^;]+)/.exec(request.headers.cookie ?? '')?.[1];
  return raw && z.uuid().safeParse(raw).success ? raw : null;
}

function owner(key: string) {
  return createHash('sha256').update(key).digest('hex');
}

function requireOwner(request: FastifyRequest) {
  const key = session(request);
  if (!key) throw new AppError('UNAUTHORIZED', 'Откройте витрину в браузере, где оформляли заказ. Для покупки нужны cookies.');
  return owner(key);
}

const stylesheet = `
*{box-sizing:border-box}html{color-scheme:dark;background:#111720;color:#f5f6f7;font:16px/1.5 Inter,system-ui,sans-serif}
body{margin:0}main{max-width:38rem;margin:auto;padding:clamp(24px,6vw,72px) 20px}
header,footer,.row{display:flex;align-items:center;justify-content:space-between;gap:12px}
header{border-bottom:1px solid #3b444e;padding-bottom:18px}header a{color:#fff;font-size:1.15rem;font-weight:700}
.star{color:#f3c75e}section{margin:32px 0;padding:clamp(20px,5vw,36px);background:#1b2430;border-radius:20px}
h1{font-size:clamp(2rem,7vw,3rem);line-height:1.05;letter-spacing:-.04em;margin:0 0 24px}h2{font-size:1.15rem}
label,small{display:block}input{display:block;width:100%;margin:6px 0 18px;font:inherit;color:inherit;background:#111720;border:1px solid #71808e;border-radius:8px;padding:12px}
button,.button{display:inline-block;border:0;border-radius:10px;padding:12px 18px;background:#f3c75e;color:#171c22;font:inherit;font-weight:700;cursor:pointer;text-decoration:none}
a{color:#b4d7ff}small,footer,dt{color:#bcc5cf}dd{margin:0;overflow-wrap:anywhere;font-weight:600}
dl{display:grid;grid-template-columns:auto 1fr;gap:10px 24px}dd{text-align:right}.amount{font-size:1.4rem}
li{margin:8px 0}.id{overflow-wrap:anywhere;font-family:monospace}footer{flex-wrap:wrap;font-size:.9rem}
@media(max-width:380px){dl{display:block}dd{text-align:left;margin-bottom:12px}}
`;

function page(title: string, content: string, support: string, refresh = false) {
  return `<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
    ${refresh ? '<meta http-equiv="refresh" content="40">' : ''}<title>${escapeHtml(title)} · iStockApps</title>
    <style>${stylesheet}</style></head><body><main><header><a href="/stars">iStockApps</a><span class="star" aria-hidden="true">✦</span></header>
    <section><h1>${escapeHtml(title)}</h1>${content}</section><footer><span>Оплата через WATA</span>
    <a href="${escapeHtml(support)}">Поддержка</a></footer></main></body></html>`;
}

function summary(username: string, count: number, amount: number) {
  return `<dl><dt>Получатель</dt><dd>@${escapeHtml(username)}</dd><dt>Количество</dt><dd>${count} Stars</dd>
    <dt>К оплате</dt><dd class="amount">${formatRub(amount)}</dd></dl>`;
}

function orderPage(row: WataStarsOrder) {
  const link = row.state === 'Pending' && row.paymentUrl
    ? `<a class="button" rel="noreferrer" href="${escapeHtml(row.paymentUrl)}">Оплатить через WATA</a>` : '';
  const noLink = !row.paymentUrl && ['Creating', 'Uncertain', 'Pending'].includes(row.state);
  return `${summary(row.username, row.count, row.amountKopecks)}<p>${labels[row.state] ?? 'Статус уточняется'}</p>
    ${noLink ? '<p>Платёжная ссылка уточняется. Если она долго не появляется, сообщите номер заказа поддержке.</p>' : ''}
    ${link}<p><small>Номер заказа</small><span class="id">${row.id}</span></p><a href="/stars">К витрине</a>`;
}

export async function wataStorefront(app: FastifyInstance, deps: {
  store: WataStore; publicUrl: string; support: string;
}) {
  const { store, support } = deps;
  app.addContentTypeParser('application/x-www-form-urlencoded', { parseAs: 'string' }, (_req, body, done) =>
    done(null, Object.fromEntries(new URLSearchParams(String(body)))));
  app.addHook('onRequest', async (request, reply) => {
    reply.type('text/html; charset=utf-8').header('cache-control', 'no-store')
      .header('content-security-policy', "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'");
    if (request.method === 'POST' && request.headers.origin && request.headers.origin !== new URL(deps.publicUrl).origin) {
      throw new AppError('UNAUTHORIZED', 'Откройте форму на сайте магазина.');
    }
  });
  app.setErrorHandler((error, request, reply) => {
    const known = error instanceof AppError;
    const status = error instanceof Error && 'statusCode' in error && typeof error.statusCode === 'number'
      ? error.statusCode : 500;
    if (status >= 500) request.log.error({ status }, 'WATA storefront request failed');
    const message = known ? error.message : status === 429 ? 'Слишком много запросов. Попробуйте чуть позже.' : 'Попробуйте ещё раз позже.';
    return reply.status(status).type('text/html').send(page('Не удалось продолжить',
      `<p>${escapeHtml(message)}</p><a href="/stars">Вернуться к покупке</a>`, support));
  });
  app.get('/stars', async (request, reply) => {
    const existing = session(request);
    if (!existing) {
      const secure = new URL(deps.publicUrl).protocol === 'https:' ? '; Secure' : '';
      reply.header('set-cookie', `stars_session=${randomUUID()}; Path=/stars; HttpOnly; SameSite=Lax; Max-Age=7776000${secure}`);
    }
    const rows = existing ? await store.recent(owner(existing)) : [];
    const history = rows.length ? `<h2>Последние заказы</h2><ul>${rows.map((r) =>
      `<li><a href="/stars/orders/${r.id}">${r.count} Stars · @${escapeHtml(r.username)}</a> · ${labels[r.state] ?? 'Обработка'}</li>`).join('')}</ul>` : '';
    return page('Купить Telegram Stars', `<form action="/stars/quote" method="post">
      <label>Имя получателя в Telegram<input type="text" name="username" required maxlength="33" placeholder="@username" autocomplete="off"></label>
      <label>Количество Stars<input type="number" name="count" required min="50" max="50000" step="1" value="50"></label>
      <button>Проверить цену</button></form>${history}`, support);
  });
  app.post('/stars/quote', writeLimit, async (request) => {
    requireOwner(request);
    const input = parseInput(selection, request.body);
    const amount = await store.quote(input);
    return page('Проверьте заказ', `${summary(input.username, input.count, amount)}
      <form method="post" action="/stars/orders"><input type="hidden" name="checkoutId" value="${randomUUID()}">
      <input type="hidden" name="username" value="${escapeHtml(input.username)}"><input type="hidden" name="count" value="${input.count}">
      <input type="hidden" name="amountKopecks" value="${amount}"><div class="row"><button>Выставить счёт</button>
      <a href="/stars">Изменить</a></div></form>`, support);
  });
  app.post('/stars/orders', writeLimit, async (request, reply) => {
    const row = await store.open(requireOwner(request), parseInput(checkout, request.body));
    return reply.redirect('/stars/orders/' + row.id, 303);
  });
  app.get('/stars/orders/:id', async (request) => {
    const { id } = parseInput(receipt, request.params);
    const row = await store.owned(id, requireOwner(request));
    return page('Ваш заказ', orderPage(row), support, !['Success', 'Fail', 'Refunded'].includes(row.state));
  });
}

export async function wataWebhook(app: FastifyInstance, deps: { api: Pick<WataStars, 'authentic'>; store: WataStore }) {
  app.removeContentTypeParser('application/json');
  app.addContentTypeParser('application/json', { parseAs: 'buffer' }, (_request, body, done) => done(null, body));
  app.post('/webhooks/wata', async (request, reply) => {
    const signature = request.headers['x-signature'];
    const raw = request.body;
    if (!Buffer.isBuffer(raw) || typeof signature !== 'string' || !await deps.api.authentic(raw, signature)) {
      return reply.code(401).send();
    }
    let data: unknown;
    try { data = JSON.parse(raw.toString('utf8')); } catch { return reply.code(400).send(); }
    const notice = z.object({ orderId: z.uuid() }).safeParse(data);
    if (notice.success) await deps.store.wake(notice.data.orderId);
    return reply.code(200).send();
  });
}
