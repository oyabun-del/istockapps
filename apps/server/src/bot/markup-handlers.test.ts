import { Bot } from 'grammy';
import { expect, it, vi } from 'vitest';
import { silentLogger } from '../lib/logger.js';
import { MemorySettingRepository } from '../repositories/memory/settings-repositories.js';
import { CategoryMarkup } from '../services/category-markup.js';
import { registerMarkupHandlers } from './markup-handlers.js';

function setup() {
  const bot = new Bot('test-token', { botInfo: {
    id: 1, first_name: 'Shop', username: 'test_bot', is_bot: true, can_join_groups: true,
    can_read_all_group_messages: false, supports_inline_queries: false, can_connect_to_business: false,
    has_main_web_app: true, has_topics_enabled: false, allows_users_to_create_topics: false,
    can_manage_bots: false, supports_join_request_queries: false,
  } });
  const calls = vi.fn();
  let messageId = 100;
  bot.api.config.use(async (_previous, method, payload) => {
    calls(method, payload);
    return { ok: true, result: method === 'sendMessage' ? { message_id: ++messageId } : true } as never;
  });
  const service = new CategoryMarkup(new MemorySettingRepository(), 1000);
  registerMarkupHandlers(bot, { markup: service, adminIds: [7], logger: silentLogger });
  let updateId = 0;
  const user = (id: number) => ({ id, is_bot: false as const, first_name: 'Tester' });
  const chat = (id: number) => ({ id, type: 'private' as const, first_name: 'Tester' });
  const message = (id: number, text: string, replyTo?: number) => bot.handleUpdate({ update_id: ++updateId, message: {
    message_id: updateId, date: 1, chat: chat(id), from: user(id), text,
    ...(text === '/markup' && { entities: [{ type: 'bot_command' as const, offset: 0, length: 7 }] }),
    ...(replyTo && { reply_to_message: { message_id: replyTo, date: 1, chat: chat(id), reply_to_message: undefined } }),
  } });
  const callback = (id: number, data: string) => bot.handleUpdate({ update_id: ++updateId, callback_query: {
    id: String(updateId), from: user(id), chat_instance: 'chat', data,
    message: { message_id: 101, date: 1, chat: chat(id) },
  } });
  const lastReply = () => calls.mock.calls.filter(([method]) => method === 'sendMessage').at(-1)?.[1];
  return { calls, message, callback, service, lastReply };
}

it('allows a private admin to preview and confirm a decimal rate and reset it', async () => {
  const app = setup();
  await app.message(7, '/markup');
  expect(app.lastReply().text).toContain('Roblox');
  await app.callback(7, 'markup:edit:roblox');
  await app.message(7, '12,5', 102);
  const confirm = app.lastReply().reply_markup.inline_keyboard[0][0].callback_data;
  expect(app.lastReply().text).toContain('12,5%');
  await expect(app.service.get('roblox')).resolves.toMatchObject({ bps: 1000, inherited: true });
  await app.callback(8, confirm);
  await expect(app.service.get('roblox')).resolves.toMatchObject({ bps: 1000 });
  await app.callback(7, confirm);
  await expect(app.service.get('roblox')).resolves.toMatchObject({ bps: 1250, inherited: false });
  await app.callback(7, 'markup:edit:roblox');
  await app.callback(7, 'markup:reset:roblox');
  await app.callback(7, app.lastReply().reply_markup.inline_keyboard[0][0].callback_data);
  await expect(app.service.get('roblox')).resolves.toMatchObject({ bps: 1000, inherited: true });
});

it('keeps content and edit actions private to configured admins', async () => {
  const app = setup();
  await app.message(8, '/markup');
  await app.callback(8, 'markup:edit:roblox');
  expect(app.lastReply()).toBeUndefined();
  await expect(app.service.get('roblox')).resolves.toMatchObject({ inherited: true });
});

it('ignores unrelated messages, rejects invalid percentages and supports cancelling', async () => {
  const app = setup();
  await app.callback(7, 'markup:edit:roblox');
  await app.message(7, '42');
  expect(app.lastReply().text).toContain('текущая наценка');
  await app.message(7, '123', 101);
  expect(app.lastReply().text).toContain('Введите число от 0 до 100');
  await app.message(7, '0', 101);
  const cancel = app.lastReply().reply_markup.inline_keyboard[0][1].callback_data;
  await app.callback(7, cancel);
  expect(app.lastReply().text).toBe('Изменение отменено.');
  await expect(app.service.get('roblox')).resolves.toMatchObject({ inherited: true });
});
