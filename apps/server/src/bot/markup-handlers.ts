import { randomBytes } from 'node:crypto';
import { InlineKeyboard, type Bot, type Context } from 'grammy';
import type { Logger } from '../lib/logger.js';
import { MARKUP_CATEGORIES, isMarkupCategory, parseMarkupPercent, type CategoryMarkup, type MarkupCategory } from '../services/category-markup.js';

const CALLBACK = /^markup:(edit|reset|confirm|cancel):([a-z0-9_]+)$/;
const DRAFT_TTL_MS = 10 * 60_000;
const percent = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 });
const formatRate = (bps: number) => `${percent.format(bps / 100)}%`;

type Draft = {
  category: MarkupCategory;
  version: string | null;
  expiresAt: number;
} & ({ prompt: number } | { token: string; bps: number | null });

export function registerMarkupHandlers(bot: Bot, deps: {
  markup: CategoryMarkup;
  adminIds?: readonly number[];
  logger: Logger;
}): void {
  const { markup } = deps;
  const drafts = new Map<number, Draft>();

  function adminId(ctx: Context): number | undefined {
    const id = ctx.from?.id;
    return id !== undefined && ctx.chat?.type === 'private' && deps.adminIds?.includes(id) ? id : undefined;
  }

  function currentDraft(id: number): Draft | undefined {
    const draft = drafts.get(id);
    if (draft && draft.expiresAt > Date.now()) return draft;
    drafts.delete(id);
    return undefined;
  }

  async function showRates(ctx: Context): Promise<void> {
    const keys = Object.keys(MARKUP_CATEGORIES).filter(isMarkupCategory);
    const rows = await Promise.all(keys.map(async (category) => ({ category, ...await markup.get(category) })));
    const keyboard = new InlineKeyboard();
    const lines = rows.map(({ category, bps, inherited }) => {
      const label = MARKUP_CATEGORIES[category];
      keyboard.text(label, `markup:edit:${category}`).row();
      return `${label} — ${formatRate(bps)} (${inherited ? 'общая' : 'своя'})`;
    });
    await ctx.reply([`Наценки · общая ставка ${formatRate(markup.defaultBps)}`, ...lines].join('\n'), {
      reply_markup: keyboard,
    });
  }

  async function preview(ctx: Context, id: number, draft: Draft, bps: number | null): Promise<void> {
    const token = randomBytes(8).toString('hex');
    const label = MARKUP_CATEGORIES[draft.category];
    const change = bps === null ? `общая ставка ${formatRate(markup.defaultBps)}` : formatRate(bps);
    await ctx.reply(`${label} · новая наценка — ${change}. Сохранить?`, {
      reply_markup: new InlineKeyboard().text('Сохранить', `markup:confirm:${token}`).text('Отмена', `markup:cancel:${token}`),
    });
    drafts.set(id, { category: draft.category, version: draft.version, expiresAt: Date.now() + DRAFT_TTL_MS, token, bps });
  }

  bot.command('markup', async (ctx) => {
    const id = adminId(ctx);
    if (id === undefined) return;
    drafts.delete(id);
    await showRates(ctx);
  });

  bot.callbackQuery(CALLBACK, async (ctx) => {
    const id = adminId(ctx);
    const [, action, value] = ctx.match;
    await ctx.answerCallbackQuery();
    if (id === undefined || !value) return;

    if (action === 'edit' && isMarkupCategory(value)) {
      const rate = await markup.get(value);
      const prompt = await ctx.reply(
        `${MARKUP_CATEGORIES[value]} · текущая наценка ${formatRate(rate.bps)}. Ответьте на это сообщение процентом от 0 до 100, например 12,5.`,
        { reply_markup: new InlineKeyboard().text('Сбросить до общей', `markup:reset:${value}`) },
      );
      drafts.set(id, { category: value, version: rate.version, expiresAt: Date.now() + DRAFT_TTL_MS, prompt: prompt.message_id });
      return;
    }

    const draft = currentDraft(id);
    if (action === 'reset' && draft && 'prompt' in draft && draft.category === value) {
      await preview(ctx, id, draft, null);
      return;
    }
    if ((action !== 'confirm' && action !== 'cancel') || !draft || !('token' in draft) || draft.token !== value) {
      await ctx.reply('Это действие устарело. Откройте /markup.');
      return;
    }
    drafts.delete(id);
    if (action === 'cancel') {
      await ctx.reply('Изменение отменено.');
      return;
    }

    try {
      if (await markup.save(draft.category, draft.version, draft.bps)) {
        await ctx.reply('Наценка сохранена.');
      } else {
        await ctx.reply('Ставку уже изменили. Проверьте текущую наценку и повторите изменение.');
      }
      await showRates(ctx);
    } catch (error) {
      deps.logger.error({ err: error, adminId: id, category: draft.category }, 'Failed to save category markup');
      await ctx.reply('Не удалось сохранить наценку. Откройте /markup и проверьте текущую ставку.');
    }
  });

  bot.on('message:text', async (ctx, next) => {
    const id = adminId(ctx);
    if (id === undefined) return next();
    const draft = currentDraft(id);
    if (!draft || !('prompt' in draft) || ctx.message.reply_to_message?.message_id !== draft.prompt) return next();
    const bps = parseMarkupPercent(ctx.message.text);
    if (bps === null) {
      await ctx.reply('Введите число от 0 до 100 с точностью до двух знаков. Ответьте на исходное сообщение с текущей ставкой.');
      return;
    }
    await preview(ctx, id, draft, bps);
  });
}
