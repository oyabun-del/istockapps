import { Bot, GrammyError, InlineKeyboard, type Context } from 'grammy';
import type { ChannelFetcher } from '../services/channel-info-service.js';
import type { ChatMemberFetcher, SubscriptionService } from '../services/subscription-service.js';
import type { MessageSender } from '../services/notification-service.js';
import type { UserRepository } from '../repositories/repositories.js';
import { getErrorMessage } from '../lib/app-error.js';
import type { Logger } from '../lib/logger.js';
import type { BroadcastTelegram } from '../services/broadcast-port.js';
import type { BroadcastService } from '../services/broadcast-service.js';
import type { PartnerAdminService } from '../services/partner-admin-service.js';
import { createBroadcastTelegram } from './broadcast-adapter.js';
import { registerBroadcastHandlers } from './broadcast-handlers.js';
import { withLegalButtons } from './legal-buttons.js';
import { registerShopAdminHandlers, type ShopAdminHandlerDeps } from './shop-admin-handlers.js';
import {
  CHECK_SUBSCRIPTION_PATTERN,
  handleSubscriptionGate,
  replySubscribeFirst,
  safeIsSubscribed,
} from './subscription-gate.js';
import { BOT_TEXT } from './texts.js';
import { createInstructionVideo, type InstructionVideo } from './instruction-video.js';
import type { OrderService } from '../services/order-service.js';
import type { WataStore } from '../services/wata-store.js';

const ORDER_PAYLOAD = /^\d+$/;
const MENU_BUTTON_TEXT = 'Магазин';
const PUBLIC_COMMANDS = [
  { command: 'start', description: 'Открыть магазин' },
  { command: 'support', description: 'Поддержка' },
  { command: 'paysupport', description: 'Помощь с оплатой' },
  { command: 'instruction', description: 'Видеоинструкция по установке' },
];
/** Shown only in the admins' own chats. */
const ADMIN_COMMANDS = [
  ...PUBLIC_COMMANDS,
  { command: 'stats', description: 'Статистика продаж' },
  { command: 'payments', description: 'Приём оплат' },
  { command: 'promo', description: 'Промокоды' },
  { command: 'broadcast', description: 'Рассылка пользователям' },
  { command: 'balance', description: 'Баланс Install-IOS' },
  { command: 'sync', description: 'Обновить каталог' },
  { command: 'refundstars', description: 'Вернуть Stars по заказу' },
];

export interface BotDeps {
  webAppUrl: string;
  channelUrl: string;
  supportUrl: string;
  users: UserRepository;
  subscription: SubscriptionService;
  logger: Logger;
  /** Only these users may run admin commands; everyone else gets no answer. */
  adminIds?: readonly number[];
  adminLink?: (id: number) => Promise<string | null>;
  /** null when the Install-IOS integration is off. */
  partnerAdmin?: Pick<PartnerAdminService, 'balanceText' | 'syncText'> | null;
  /** Admin broadcasts; absent in tests that do not need them. */
  broadcasts?: BroadcastService | null;
  /** Payments mode and promo codes (/payments, /promo). */
  shopAdmin?: ShopAdminHandlerDeps['shopAdmin'];
  /** Sales reports (/stats). */
  salesStats?: ShopAdminHandlerDeps['salesStats'];
  instruction?: Pick<InstructionVideo, 'send'>;
  orders?: OrderService;
  starsSandbox?: boolean;
  wata?: Pick<WataStore, 'review' | 'reviews'>;
}

export function createBot(token: string, sandbox = false): Bot {
  return new Bot(token, { client: { environment: sandbox ? 'test' : 'prod' } });
}

export function createChatMemberFetcher(bot: Bot): ChatMemberFetcher {
  return async (chatId, userId) => {
    const member = await bot.api.getChatMember(chatId, userId);
    return { status: member.status, isMember: 'is_member' in member ? member.is_member : undefined };
  };
}

/** Everything the services need from Telegram; swapped for createOfflineTelegram in TELEGRAM_OFFLINE mode. */
export interface TelegramAdapters {
  fetchMember: ChatMemberFetcher;
  fetchChannel: ChannelFetcher;
  sender: MessageSender;
  broadcast: BroadcastTelegram;
  instruction?: InstructionVideo;
  api?: Bot['api'];
}

export function createBotTelegram(bot: Bot): TelegramAdapters {
  return {
    fetchMember: createChatMemberFetcher(bot),
    fetchChannel: createChannelFetcher(bot),
    sender: createMessageSender(bot),
    broadcast: createBroadcastTelegram(bot),
    instruction: createInstructionVideo(bot),
    api: bot.api,
  };
}

export function createChannelFetcher(bot: Bot): ChannelFetcher {
  return async (chatId) => {
    const [chat, memberCount] = await Promise.all([bot.api.getChat(chatId), bot.api.getChatMemberCount(chatId)]);
    return { title: 'title' in chat && chat.title ? chat.title : chatId, memberCount };
  };
}

export function createMessageSender(bot: Bot): MessageSender {
  return {
    async send(chatId, html, button) {
      const keyboard = button
        ? button.webAppUrl
          ? new InlineKeyboard().webApp(button.text, button.webAppUrl)
          : new InlineKeyboard().url(button.text, button.url ?? '')
        : undefined;
      await bot.api.sendMessage(chatId, html, {
        parse_mode: 'HTML',
        reply_markup: keyboard,
        link_preview_options: { is_disabled: true },
      });
    },
  };
}

function shopKeyboard(deps: BotDeps, startParam?: string): InlineKeyboard {
  const url = startParam ? `${deps.webAppUrl}#/orders/${encodeURIComponent(startParam)}` : deps.webAppUrl;
  const keyboard = new InlineKeyboard().webApp('🛍 Открыть магазин', url).row().url('💬 Поддержка', deps.supportUrl);
  return withLegalButtons(keyboard, deps.webAppUrl);
}

/** Order id from `/start <id>` or from the callback data; anything else is ignored. */
function orderPayload(match: Context['match']): string | undefined {
  if (typeof match === 'string') return ORDER_PAYLOAD.test(match) ? match : undefined;
  const captured = match?.[1];
  return captured && ORDER_PAYLOAD.test(captured) ? captured : undefined;
}

export async function handleStart(ctx: Context, deps: BotDeps): Promise<void> {
  const from = ctx.from;
  if (!from || ctx.chat?.type !== 'private') return;

  await deps.users.upsert({
    id: from.id,
    firstName: from.first_name,
    lastName: from.last_name ?? null,
    username: from.username ?? null,
    photoUrl: null,
  });
  // A blocked user can only write again after unblocking the bot, which sends /start.
  await deps.users.setBotBlockedAt(from.id, null);

  const payload = orderPayload(ctx.match);
  const isSubscribed = await safeIsSubscribed(deps, from.id, true);
  if (isSubscribed === null) {
    await ctx.reply(BOT_TEXT.checkFailed);
    return;
  }
  if (!isSubscribed) {
    await replySubscribeFirst(ctx, deps, payload);
    return;
  }
  await ctx.reply(BOT_TEXT.welcome(from.first_name), { parse_mode: 'HTML', reply_markup: shopKeyboard(deps, payload) });
}

export async function handleCheckSubscription(ctx: Context, deps: BotDeps): Promise<void> {
  const isSubscribed = await safeIsSubscribed(deps, ctx.from?.id ?? 0, true);
  if (!isSubscribed) {
    await ctx.answerCallbackQuery({
      text: isSubscribed === null ? BOT_TEXT.checkFailed : BOT_TEXT.stillNotSubscribed,
      show_alert: true,
    });
    return;
  }
  await ctx.answerCallbackQuery({ text: BOT_TEXT.thanks });
  await ctx.editMessageText(BOT_TEXT.welcome(ctx.from?.first_name ?? ''), {
    parse_mode: 'HTML',
    reply_markup: shopKeyboard(deps, orderPayload(ctx.match)),
  });
}

type PartnerAdmin = NonNullable<BotDeps['partnerAdmin']>;

/** Admin-only, private chat only: others get no reply, and partner figures never land in a group. */
export async function handleAdminCommand(
  ctx: Context,
  deps: BotDeps,
  run: (admin: PartnerAdmin) => Promise<string>,
): Promise<void> {
  const userId = ctx.from?.id;
  if (userId === undefined || !deps.adminIds?.includes(userId)) return;
  if (ctx.chat?.type !== 'private') return;
  if (!deps.partnerAdmin) {
    await ctx.reply(BOT_TEXT.partnerDisabled);
    return;
  }
  try {
    await ctx.reply(await run(deps.partnerAdmin), { parse_mode: 'HTML' });
  } catch (error: unknown) {
    deps.logger.error({ err: getErrorMessage(error) }, 'Admin command failed');
    await ctx.reply(BOT_TEXT.partnerFailed);
  }
}

export function registerBotHandlers(bot: Bot, deps: BotDeps): void {
  bot.command('admin', async (ctx) => {
    if (ctx.chat?.type !== 'private' || !ctx.from || !deps.adminIds?.includes(ctx.from.id) || !deps.adminLink) return;
    const url = await deps.adminLink(ctx.from.id);
    if (url) await ctx.reply('Одноразовая ссылка действует 5 минут.', {
      reply_markup: { inline_keyboard: [[{ text: 'Открыть админку', url }]] },
    });
  });
  bot.command('wata', async (ctx) => {
    if (ctx.chat?.type !== 'private' || !ctx.from || !deps.adminIds?.includes(ctx.from.id) || !deps.wata) return;
    const parts = ctx.match.trim().split(/\s+/);
    if (!ctx.match.trim()) {
      const rows = await deps.wata.reviews();
      await ctx.reply(rows.length ? rows.map((r) =>
        `${r.id} · @${r.username} · ${r.count} Stars · ${r.amountKopecks / 100} ₽`).join('\n') : 'Заказов WATA на проверке нет.');
      return;
    }
    const [action, id] = parts;
    if (parts.length !== 2 || !id || !/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(id) ||
      (action !== 'confirm' && action !== 'reject')) {
      await ctx.reply('После проверки заказа отправьте /wata confirm <UUID> или /wata reject <UUID>.');
      return;
    }
    try {
      await deps.wata.review(id, action);
      await ctx.reply('Решение передано WATA. Статус обновится после сверки.');
    } catch {
      await ctx.reply('Проверьте статус заказа в WATA перед повтором решения.');
    }
  });
  bot.on('pre_checkout_query', async (ctx) => {
    const query = ctx.preCheckoutQuery;
    const approved = await deps.orders?.approveStarsCheckout({
      userId: query.from.id, amount: query.total_amount, currency: query.currency, payload: query.invoice_payload,
    }, query.id).catch(() => false);
    if (approved) await ctx.answerPreCheckoutQuery(true);
    else await ctx.answerPreCheckoutQuery(false, { error_message: 'Счёт недействителен. Откройте магазин и проверьте заказ.' });
  });
  bot.on('message:successful_payment', async (ctx) => {
    const paid = ctx.message.successful_payment;
    if (!ctx.from) return;
    await deps.orders?.receiveStarsPayment({
      userId: ctx.from.id, amount: paid.total_amount, currency: paid.currency, payload: paid.invoice_payload,
    }, paid.telegram_payment_charge_id, deps.starsSandbox ?? false);
  });
  bot.on('message:refunded_payment', async (ctx) => {
    const refund = ctx.message.refunded_payment;
    if (ctx.chat.type !== 'private') return;
    await deps.orders?.receiveStarsRefund({
      userId: ctx.chat.id, amount: refund.total_amount, currency: refund.currency, payload: refund.invoice_payload,
    }, refund.telegram_payment_charge_id, deps.starsSandbox ?? false);
  });
  bot.command('instruction', async (ctx) => {
    if (ctx.chat?.type !== 'private') return;
    if (!deps.instruction) return;
    try {
      await deps.instruction.send(ctx.chat.id);
    } catch {
      await ctx.reply('Видео временно недоступно. Попробуйте позже.');
    }
  });
  bot.command('paysupport', (ctx) =>
    ctx.reply(BOT_TEXT.support, { reply_markup: new InlineKeyboard().url('💬 Написать в поддержку', deps.supportUrl) }),
  );
  bot.command('refundstars', async (ctx) => {
    if (ctx.chat?.type !== 'private' || !ctx.from || !deps.adminIds?.includes(ctx.from.id)) return;
    const match = /^(\d+)\s+confirmed$/.exec(ctx.match.trim());
    if (!match) {
      await ctx.reply('Сверьте отказ FazerCards, затем отправьте /refundstars <номер заказа> confirmed.');
      return;
    }
    const id = Number(match[1]);
    const refunded = Number.isSafeInteger(id) && await deps.orders?.refundStarsOrder(id);
    await ctx.reply(refunded ? 'Платёж возвращён.' : 'Заказ недоступен для возврата.');
  });
  // Store commands below require a subscription, with the exceptions listed in the gate.
  bot.use((ctx, next) => handleSubscriptionGate(ctx, deps, next));
  bot.command('start', (ctx) => handleStart(ctx, deps));
  bot.command('support', (ctx) =>
    ctx.reply(BOT_TEXT.support, { reply_markup: new InlineKeyboard().url('💬 Написать в поддержку', deps.supportUrl) }),
  );
  bot.callbackQuery(CHECK_SUBSCRIPTION_PATTERN, (ctx) => handleCheckSubscription(ctx, deps));
  bot.command('balance', (ctx) => handleAdminCommand(ctx, deps, (admin) => admin.balanceText()));
  bot.command('sync', (ctx) => handleAdminCommand(ctx, deps, (admin) => admin.syncText()));
  registerShopAdminHandlers(bot, deps);
  registerBroadcastHandlers(bot, deps);

  bot.catch((error) => {
    const description = error.error instanceof GrammyError ? error.error.description : getErrorMessage(error.error);
    deps.logger.error({ updateId: error.ctx.update.update_id, err: description }, 'Bot handler failed');
  });
}

/** One-time setup on startup: menu button and command lists. Failures are logged, not fatal. */
export async function configureBot(bot: Bot, deps: Pick<BotDeps, 'webAppUrl' | 'logger' | 'adminIds' | 'adminLink'>): Promise<void> {
  await configureAdminCommands(bot, deps);
  try {
    await bot.api.setMyCommands(PUBLIC_COMMANDS);
    await bot.api.setChatMenuButton({
      menu_button: { type: 'web_app', text: MENU_BUTTON_TEXT, web_app: { url: deps.webAppUrl } },
    });
  } catch (error: unknown) {
    deps.logger.warn({ err: getErrorMessage(error) }, 'Bot setup failed (check BOT_TOKEN; the menu button also needs an https WEBAPP_URL)');
  }
}

async function configureAdminCommands(bot: Bot, deps: Pick<BotDeps, 'logger' | 'adminIds' | 'adminLink'>): Promise<void> {
  const adminIds = deps.adminIds ?? [];
  const commands = deps.adminLink ? [...ADMIN_COMMANDS, { command: 'admin', description: 'Веб-админка' }] : ADMIN_COMMANDS;
  const results = await Promise.allSettled(
    adminIds.map((chatId) => bot.api.setMyCommands(commands, { scope: { type: 'chat', chat_id: chatId } })),
  );
  results.forEach((result, index) => {
    if (result.status === 'rejected') {
      deps.logger.warn(
        { adminId: adminIds[index], err: getErrorMessage(result.reason) },
        'Admin commands not set (has the admin pressed /start in the bot?)',
      );
    }
  });
}
