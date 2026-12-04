import { Bot, type Context } from 'grammy';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppError } from '../lib/app-error.js';
import { silentLogger } from '../lib/logger.js';
import { SubscriptionService } from '../services/subscription-service.js';
import { BUYER, createTestContext, type TestContext } from '../test/fixtures.js';
import {
  configureBot,
  createChatMemberFetcher,
  createMessageSender,
  handleAdminCommand,
  handleCheckSubscription,
  handleStart,
  registerBotHandlers,
  type BotDeps,
} from './bot.js';

let ctx: TestContext;
let deps: BotDeps;

beforeEach(() => {
  ctx = createTestContext();
  deps = {
    webAppUrl: 'https://shop.example.com',
    channelUrl: 'https://t.me/test_channel',
    supportUrl: 'https://t.me/support',
    users: ctx.repos.users,
    subscription: ctx.subscription,
    logger: silentLogger,
  };
});

function fakeContext(match: string | RegExpMatchArray = '') {
  const reply = vi.fn().mockResolvedValue(undefined);
  const answerCallbackQuery = vi.fn().mockResolvedValue(undefined);
  const editMessageText = vi.fn().mockResolvedValue(undefined);
  const context = {
    from: { id: BUYER.id, first_name: BUYER.firstName, username: BUYER.username, is_bot: false },
    chat: { id: BUYER.id, type: 'private' },
    match,
    reply,
    answerCallbackQuery,
    editMessageText,
  } as unknown as Context;
  return { context, reply, answerCallbackQuery, editMessageText };
}

function keyboardJson(call: unknown[] | undefined): string {
  return JSON.stringify((call?.[1] as { reply_markup?: unknown } | undefined)?.reply_markup ?? null);
}

it('sends the video on /instruction in a private chat without requiring a purchase', async () => {
  const send = vi.fn().mockResolvedValue(undefined);
  const bot = new Bot('test-token', { botInfo: {
    id: 1, first_name: 'Shop', username: 'test_bot', is_bot: true, can_join_groups: true,
    can_read_all_group_messages: false, supports_inline_queries: false,
    can_connect_to_business: false, has_main_web_app: true,
    has_topics_enabled: false, allows_users_to_create_topics: false,
    can_manage_bots: false, supports_join_request_queries: false,
  } });
  registerBotHandlers(bot, { ...deps, instruction: { send } });
  const user = { id: BUYER.id, first_name: 'Buyer', is_bot: false } as const;
  await bot.handleUpdate({ update_id: 1, message: {
    message_id: 1, date: 1, chat: { id: BUYER.id, type: 'private', first_name: 'Buyer' }, from: user,
    text: '/instruction', entities: [{ type: 'bot_command', offset: 0, length: 12 }],
  } });
  expect(send).toHaveBeenCalledExactlyOnceWith(BUYER.id);
});

it('issues the browser link only for an allowlisted user in a private chat', async () => {
  const bot = new Bot('test-token', { botInfo: {
    id: 1, first_name: 'Shop', username: 'test_bot', is_bot: true, can_join_groups: true,
    can_read_all_group_messages: false, supports_inline_queries: false, can_connect_to_business: false,
    has_main_web_app: true, has_topics_enabled: false, allows_users_to_create_topics: false,
    can_manage_bots: false, supports_join_request_queries: false,
  } });
  const send = vi.fn();
  bot.api.config.use(async (previous, method, payload, signal) => {
    if (method !== 'sendMessage') return previous(method, payload, signal);
    send(payload);
    return { ok: true, result: {} as never };
  });
  const url = 'https://shop.example.com/admin/#login=fixture';
  const adminLink = vi.fn().mockResolvedValue(url);
  registerBotHandlers(bot, { ...deps, adminIds: [BUYER.id], adminLink });
  for (const [id, privateChat] of [[BUYER.id + 1, true], [BUYER.id, false], [BUYER.id, true]] as const) {
    await bot.handleUpdate({ update_id: id, message: {
      message_id: 1, date: 1, chat: privateChat ? { id, type: 'private', first_name: 'Buyer' }
        : { id: -10, type: 'group', title: 'Group' },
      from: { id, first_name: 'Buyer', is_bot: false }, text: '/admin',
      entities: [{ type: 'bot_command', offset: 0, length: 6 }],
    } });
  }
  expect(adminLink).toHaveBeenCalledExactlyOnceWith(BUYER.id);
  expect(send).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ reply_markup: {
    inline_keyboard: [[{ text: 'Открыть админку', url }]],
  } }));
});

describe('/start', () => {
  it('asks to subscribe first and saves the user', async () => {
    const { context, reply } = fakeContext();

    await handleStart(context, deps);

    expect(reply.mock.calls[0]?.[0]).toContain('подпишитесь');
    expect(keyboardJson(reply.mock.calls[0])).toContain('check_subscription');
    expect(await ctx.repos.users.findById(BUYER.id)).not.toBeNull();
  });

  it('opens the shop for subscribers and deep-links to an order', async () => {
    ctx.members.set(BUYER.id, { status: 'member' });
    const { context, reply } = fakeContext('15');

    await handleStart(context, deps);

    expect(reply.mock.calls[0]?.[0]).toContain('Привет');
    expect(keyboardJson(reply.mock.calls[0])).toContain('https://shop.example.com#/orders/15');
  });

  it('offers the user documents next to the shop', async () => {
    ctx.members.set(BUYER.id, { status: 'member' });
    const { context, reply } = fakeContext();

    await handleStart(context, deps);

    const keyboard = keyboardJson(reply.mock.calls[0]);
    expect(keyboard).toContain('Пользовательское соглашение');
    expect(keyboard).toContain('https://shop.example.com#/legal/terms');
    expect(keyboard).toContain('Политика конфиденциальности');
    expect(keyboard).toContain('https://shop.example.com#/legal/privacy');
  });

  it('offers the user documents before subscribing too', async () => {
    const { context, reply } = fakeContext();

    await handleStart(context, deps);

    const keyboard = keyboardJson(reply.mock.calls[0]);
    expect(keyboard).toContain('#/legal/terms');
    expect(keyboard).toContain('#/legal/privacy');
  });

  it('opens the shop for everyone when the subscription is not required', async () => {
    const subscription = new SubscriptionService({
      channel: '@c',
      isRequired: false,
      fetchMember: vi.fn(),
      logger: silentLogger,
    });
    const { context, reply } = fakeContext();

    await handleStart(context, { ...deps, subscription });

    expect(reply.mock.calls[0]?.[0]).toContain('Привет');
  });

  it('makes a user who blocked the bot a broadcast recipient again', async () => {
    await ctx.repos.users.upsert(BUYER);
    await ctx.repos.users.setBotBlockedAt(BUYER.id, new Date());
    const { context } = fakeContext();

    await handleStart(context, deps);

    expect(await ctx.repos.users.listRecipients(null, 10)).toEqual([BUYER.id]);
  });

  it('reports when the subscription cannot be checked', async () => {
    vi.spyOn(ctx.subscription, 'isSubscribed').mockRejectedValue(new AppError('SUBSCRIPTION_CHECK_FAILED', 'x'));
    const { context, reply } = fakeContext();
    await handleStart(context, deps);
    expect(reply.mock.calls[0]?.[0]).toContain('Не удалось проверить');
  });
});

describe('subscription button', () => {
  it('alerts when still not subscribed', async () => {
    const { context, answerCallbackQuery } = fakeContext();
    await handleCheckSubscription(context, deps);
    expect(answerCallbackQuery).toHaveBeenCalledWith(expect.objectContaining({ show_alert: true }));
  });

  it('keeps the order deep link through the subscription step', async () => {
    const start = fakeContext('15');
    await handleStart(start.context, deps);
    expect(keyboardJson(start.reply.mock.calls[0])).toContain('check_subscription:15');

    ctx.members.set(BUYER.id, { status: 'member' });
    const callback = fakeContext('check_subscription:15'.match(/^check_subscription(?::(\d+))?$/) as RegExpMatchArray);
    await handleCheckSubscription(callback.context, deps);
    expect(JSON.stringify(callback.editMessageText.mock.calls[0]?.[1])).toContain('#/orders/15');
  });

  it('switches the message to the shop after subscribing', async () => {
    ctx.members.set(BUYER.id, { status: 'member' });
    const { context, editMessageText } = fakeContext();
    await handleCheckSubscription(context, deps);
    expect(editMessageText.mock.calls[0]?.[0]).toContain('Привет');
  });
});

describe('Bot API adapters', () => {
  it('sends HTML messages with optional buttons', async () => {
    const sendMessage = vi.fn().mockResolvedValue(undefined);
    const sender = createMessageSender({ api: { sendMessage } } as unknown as Bot);

    await sender.send(1, '<b>hi</b>', { text: 'Open', webAppUrl: 'https://shop.example.com' });
    await sender.send(2, 'plain');

    expect(sendMessage.mock.calls[0]?.[2]).toMatchObject({ parse_mode: 'HTML' });
    expect(JSON.stringify(sendMessage.mock.calls[0]?.[2])).toContain('web_app');
    expect(sendMessage.mock.calls[1]?.[2]?.reply_markup).toBeUndefined();
  });

  it('maps chat members', async () => {
    const getChatMember = vi
      .fn()
      .mockResolvedValueOnce({ status: 'member' })
      .mockResolvedValueOnce({ status: 'restricted', is_member: false });
    const fetchMember = createChatMemberFetcher({ api: { getChatMember } } as unknown as Bot);

    expect(await fetchMember('@c', 1)).toEqual({ status: 'member', isMember: undefined });
    expect(await fetchMember('@c', 1)).toEqual({ status: 'restricted', isMember: false });
  });

  it('configures the menu button and survives failures', async () => {
    const setMyCommands = vi.fn().mockResolvedValue(true);
    const setChatMenuButton = vi.fn().mockRejectedValue(new Error('https required'));
    const warn = vi.fn();
    await configureBot({ api: { setMyCommands, setChatMenuButton } } as unknown as Bot, {
      webAppUrl: 'http://localhost',
      logger: { ...silentLogger, warn },
    });
    expect(warn).toHaveBeenCalled();
  });

  it("shows admin commands only in the admins' chats", async () => {
    const setMyCommands = vi.fn().mockResolvedValueOnce(true).mockRejectedValueOnce(new Error('chat not found'));
    const setChatMenuButton = vi.fn().mockResolvedValue(true);
    const warn = vi.fn();

    await configureBot({ api: { setMyCommands, setChatMenuButton } } as unknown as Bot, {
      webAppUrl: 'https://shop.example.com',
      logger: { ...silentLogger, warn },
      adminIds: [111, 222],
    });

    const scoped = setMyCommands.mock.calls.filter((call) => call[1]?.scope);
    expect(scoped.map((call) => call[1].scope)).toEqual([
      { type: 'chat', chat_id: 111 },
      { type: 'chat', chat_id: 222 },
    ]);
    expect(JSON.stringify(scoped[0]?.[0])).toContain('broadcast');
    expect(scoped[0]?.[0]).not.toContainEqual(expect.objectContaining({ command: 'markup' }));
    expect(JSON.stringify(setMyCommands.mock.calls.at(-1)?.[0])).not.toContain('broadcast');
    expect(warn).toHaveBeenCalledWith(expect.objectContaining({ adminId: 222 }), expect.any(String));
  });
});

describe('admin commands', () => {
  const admin = { balanceText: vi.fn(async () => '<b>баланс</b>'), syncText: vi.fn(async () => 'ok') };

  it('stays silent for regular users', async () => {
    const { context, reply } = fakeContext();

    await handleAdminCommand(context, { ...deps, adminIds: [1], partnerAdmin: admin }, (a) => a.balanceText());

    expect(reply).not.toHaveBeenCalled();
    expect(admin.balanceText).not.toHaveBeenCalled();
  });

  it('stays silent in groups so partner figures are not posted there', async () => {
    const { context, reply } = fakeContext();
    const groupContext = { ...context, chat: { id: -100, type: 'supergroup' } } as unknown as Context;

    await handleAdminCommand(groupContext, { ...deps, adminIds: [BUYER.id], partnerAdmin: admin }, (a) => a.balanceText());

    expect(reply).not.toHaveBeenCalled();
    expect(admin.balanceText).not.toHaveBeenCalled();
  });

  it('answers admins with HTML and explains when the integration is off', async () => {
    const { context, reply } = fakeContext();
    const adminDeps = { ...deps, adminIds: [BUYER.id] };

    await handleAdminCommand(context, { ...adminDeps, partnerAdmin: admin }, (a) => a.balanceText());
    await handleAdminCommand(context, { ...adminDeps, partnerAdmin: null }, (a) => a.balanceText());

    expect(reply.mock.calls[0]).toEqual(['<b>баланс</b>', { parse_mode: 'HTML' }]);
    expect(reply.mock.calls[1]?.[0]).toContain('не подключён');
  });

  it('reports a failure without leaking details', async () => {
    const { context, reply } = fakeContext();
    const failing = { ...admin, balanceText: vi.fn(async () => Promise.reject(new Error('HTTP 503 secret'))) };

    await handleAdminCommand(context, { ...deps, adminIds: [BUYER.id], partnerAdmin: failing }, (a) => a.balanceText());

    expect(reply.mock.calls[0]?.[0]).not.toContain('secret');
  });
});
