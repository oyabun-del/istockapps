import { GrammyError, InlineKeyboard, type Bot } from 'grammy';
import type { Message, MessageEntity } from 'grammy/types';
import type { BroadcastContent, InlineButton, Keyboard } from '../domain/models.js';
import { getErrorMessage } from '../lib/app-error.js';
import type { BroadcastTelegram, CopyOutcome } from '../services/broadcast-port.js';
import { contentCustomEmojiCount, countCustomEmojiEntities } from './broadcast-content.js';

const HTTP_UNAUTHORIZED = 401;
const HTTP_FORBIDDEN = 403;
const HTTP_NOT_FOUND = 404;
const HTTP_TOO_MANY_REQUESTS = 429;
const HTTP_SERVER_ERROR = 500;
const MS_PER_SECOND = 1000;
/** Bot API descriptions for a copy whose source is gone. */
const SOURCE_MISSING = /message to copy not found|MESSAGE_ID_INVALID/i;
const NOT_MODIFIED = /message is not modified/i;

function toButton(button: InlineButton) {
  if (button.kind === 'callback') return InlineKeyboard.text(button.text, button.data);
  const label = button.iconCustomEmojiId
    ? { text: button.text, icon_custom_emoji_id: button.iconCustomEmojiId }
    : button.text;
  if (button.kind === 'web_app') return InlineKeyboard.webApp(label, button.url);
  return InlineKeyboard.url(label, button.url);
}

export function toInlineKeyboard(keyboard: Keyboard | undefined): InlineKeyboard | undefined {
  if (!keyboard || keyboard.length === 0) return undefined;
  return InlineKeyboard.from(keyboard.map((row) => row.map(toButton)));
}

export function classifyCopyError(error: unknown): CopyOutcome {
  // Not an API answer (network, timeout): the request never reached a verdict.
  if (!(error instanceof GrammyError)) return { kind: 'unavailable', reason: getErrorMessage(error) };
  if (error.error_code >= HTTP_SERVER_ERROR) return { kind: 'unavailable', reason: error.description };
  // Revoked token or wrong API address: no user can get the copy, so pause instead of failing everyone.
  if (error.error_code === HTTP_UNAUTHORIZED || error.error_code === HTTP_NOT_FOUND) {
    return { kind: 'unavailable', reason: error.description };
  }
  if (error.error_code === HTTP_TOO_MANY_REQUESTS) {
    return { kind: 'retry', afterMs: (error.parameters.retry_after ?? 1) * MS_PER_SECOND };
  }
  if (error.error_code === HTTP_FORBIDDEN) return { kind: 'blocked' };
  if (SOURCE_MISSING.test(error.description)) return { kind: 'source_missing' };
  return { kind: 'failed', reason: error.description };
}

function sendContent(
  bot: Bot,
  chatId: number,
  content: BroadcastContent,
  replyMarkup: InlineKeyboard | undefined,
): Promise<Message> {
  switch (content.kind) {
    case 'text':
      return bot.api.sendMessage(chatId, content.text, {
        ...(content.entities?.length ? { entities: [...content.entities] as MessageEntity[] } : {}),
        ...(content.linkPreviewDisabled ? { link_preview_options: { is_disabled: true } } : {}),
        reply_markup: replyMarkup,
      });
    case 'photo':
    case 'video':
    case 'animation': {
      const options = {
        ...(content.caption !== undefined ? { caption: content.caption } : {}),
        ...(content.captionEntities?.length
          ? { caption_entities: [...content.captionEntities] as MessageEntity[] }
          : {}),
        ...(content.hasSpoiler ? { has_spoiler: true } : {}),
        ...(content.showCaptionAboveMedia ? { show_caption_above_media: true } : {}),
        reply_markup: replyMarkup,
      };
      if (content.kind === 'photo') return bot.api.sendPhoto(chatId, content.fileId, options);
      if (content.kind === 'video') return bot.api.sendVideo(chatId, content.fileId, options);
      return bot.api.sendAnimation(chatId, content.fileId, options);
    }
    case 'document':
    case 'audio':
    case 'voice': {
      const options = {
        ...(content.caption !== undefined ? { caption: content.caption } : {}),
        ...(content.captionEntities?.length
          ? { caption_entities: [...content.captionEntities] as MessageEntity[] }
          : {}),
        reply_markup: replyMarkup,
      };
      if (content.kind === 'document') return bot.api.sendDocument(chatId, content.fileId, options);
      if (content.kind === 'audio') return bot.api.sendAudio(chatId, content.fileId, options);
      return bot.api.sendVoice(chatId, content.fileId, options);
    }
    case 'video_note':
      return bot.api.sendVideoNote(chatId, content.fileId, { reply_markup: replyMarkup });
    case 'sticker':
      return bot.api.sendSticker(chatId, content.fileId, { reply_markup: replyMarkup });
  }
}

function countKeyboardIcons(keyboard: Keyboard): number {
  let total = 0;
  for (const row of keyboard) {
    for (const button of row) {
      if (button.kind !== 'callback' && button.iconCustomEmojiId) total += 1;
    }
  }
  return total;
}

function wereCustomEmojisDropped(sent: Message | undefined, content: BroadcastContent, keyboard: Keyboard): boolean {
  if (!sent) return false;
  const expectedTextEmojis = contentCustomEmojiCount(content);
  if (expectedTextEmojis > 0) {
    const returnedEntities = content.kind === 'text' ? sent.entities : sent.caption_entities;
    if (countCustomEmojiEntities(returnedEntities) < expectedTextEmojis) return true;
  }
  const expectedButtonIcons = countKeyboardIcons(keyboard);
  if (expectedButtonIcons > 0 && sent.reply_markup) {
    const returnedIcons = sent.reply_markup.inline_keyboard
      .flat()
      .filter((button) => Boolean(button.icon_custom_emoji_id)).length;
    if (returnedIcons < expectedButtonIcons) return true;
  }
  return false;
}

export function createBroadcastTelegram(bot: Bot): BroadcastTelegram {
  return {
    async copy(chatId, payload, keyboard) {
      const replyMarkup = toInlineKeyboard(keyboard);
      try {
        if (payload.content) {
          const sent = await sendContent(bot, chatId, payload.content, replyMarkup);
          const customEmojiDropped = wereCustomEmojisDropped(sent, payload.content, keyboard);
          return customEmojiDropped ? { kind: 'sent', customEmojiDropped: true } : { kind: 'sent' };
        }
        if (!payload.source) return { kind: 'source_missing' };
        await bot.api.copyMessage(chatId, payload.source.chatId, payload.source.messageId, {
          reply_markup: replyMarkup,
        });
        return { kind: 'sent' };
      } catch (error: unknown) {
        return classifyCopyError(error);
      }
    },
    async sendText(chatId, html, keyboard) {
      await bot.api.sendMessage(chatId, html, {
        parse_mode: 'HTML',
        reply_markup: toInlineKeyboard(keyboard),
        link_preview_options: { is_disabled: true },
      });
    },
    async editText(chatId, messageId, html, keyboard) {
      try {
        await bot.api.editMessageText(chatId, messageId, html, {
          parse_mode: 'HTML',
          reply_markup: toInlineKeyboard(keyboard),
          link_preview_options: { is_disabled: true },
        });
      } catch (error: unknown) {
        // The same counters twice in a row: nothing to change.
        if (error instanceof GrammyError && NOT_MODIFIED.test(error.description)) return;
        throw error;
      }
    },
  };
}
