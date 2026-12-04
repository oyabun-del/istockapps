import { z } from 'zod';
import type { BroadcastButton, BroadcastEntity, Keyboard } from './models.js';

/** Telegram limits for an inline keyboard. */
const MAX_BUTTONS_PER_ROW = 8;
const MAX_BUTTONS = 100;
/** Telegram cuts longer texts anyway; a clear error is better than a silent cut. */
const MAX_TEXT_LENGTH = 64;

const SHOP_TARGET = 'shop';
const APP_TARGET = /^app:([\w.-]+)$/;
/** "Text - target": the last dash surrounded by spaces splits them, so the text may contain dashes. */
const BUTTON = /^(.*\S)\s+[-–—]\s+(\S+)$/;
const buttonUrl = z.url({ protocol: /^(https?|tg)$/ });

export type ParseResult<T> = { ok: true; value: T } | { ok: false; error: string };

interface Span {
  start: number;
  end: number;
}

type CustomEmojiEntity = Extract<BroadcastEntity, { type: 'custom_emoji' }>;

function trimSpan(source: string, start: number, end: number): Span {
  let s = start;
  let e = end;
  while (s < e && /\s/.test(source[s]!)) s += 1;
  while (e > s && /\s/.test(source[e - 1]!)) e -= 1;
  return { start: s, end: e };
}

function splitSpans(source: string, start: number, end: number, separator: string): Span[] {
  const spans: Span[] = [];
  let cursor = start;
  while (cursor <= end) {
    const next = source.indexOf(separator, cursor);
    if (next === -1 || next >= end) {
      spans.push({ start: cursor, end });
      break;
    }
    spans.push({ start: cursor, end: next });
    cursor = next + separator.length;
  }
  return spans;
}

function customEmojiEntities(entities: readonly BroadcastEntity[] | undefined): CustomEmojiEntity[] {
  if (!entities || entities.length === 0) return [];
  return entities.filter((entity): entity is CustomEmojiEntity => entity.type === 'custom_emoji');
}

/**
 * Admin markup → keyboard. One line is one row, buttons in a row are split by `|`:
 *
 *     Открыть магазин - shop
 *     Канал - https://t.me/channel | Поддержка - https://t.me/support
 *
 * `shop` opens the Mini App, `app:<id>` opens one app in it.
 * A leading Telegram custom emoji in a button label becomes `iconCustomEmojiId` (Bot API 9.4).
 */
export function parseBroadcastButtons(
  raw: string,
  webAppUrl: string,
  entities?: readonly BroadcastEntity[],
): ParseResult<Keyboard<BroadcastButton>> {
  const customEmojis = customEmojiEntities(entities);
  const lines = splitSpans(raw, 0, raw.length, '\n')
    .map((span, index) => ({ span: trimSpan(raw, span.start, span.end), number: index + 1 }))
    .filter(({ span }) => span.start < span.end);
  if (lines.length === 0) return { ok: false, error: 'Пришлите хотя бы одну кнопку.' };

  const rows: BroadcastButton[][] = [];
  for (const { span, number } of lines) {
    const row = parseRow(raw, span, webAppUrl, customEmojis);
    if (!row.ok) return { ok: false, error: `Строка ${number}: ${row.error}` };
    rows.push(row.value);
  }

  const total = rows.reduce((sum, row) => sum + row.length, 0);
  if (total > MAX_BUTTONS) return { ok: false, error: `Кнопок ${total}, а можно не больше ${MAX_BUTTONS}.` };
  return { ok: true, value: rows };
}

function parseRow(
  raw: string,
  lineSpan: Span,
  webAppUrl: string,
  customEmojis: readonly CustomEmojiEntity[],
): ParseResult<BroadcastButton[]> {
  const parts = splitSpans(raw, lineSpan.start, lineSpan.end, '|').map((span) => trimSpan(raw, span.start, span.end));
  if (parts.length > MAX_BUTTONS_PER_ROW) {
    return { ok: false, error: `в ряду можно не больше ${MAX_BUTTONS_PER_ROW} кнопок.` };
  }
  const buttons: BroadcastButton[] = [];
  for (const partSpan of parts) {
    const button = parseButton(raw, partSpan, webAppUrl, customEmojis);
    if (!button.ok) return button;
    buttons.push(button.value);
  }
  return { ok: true, value: buttons };
}

function parseButton(
  raw: string,
  partSpan: Span,
  webAppUrl: string,
  customEmojis: readonly CustomEmojiEntity[],
): ParseResult<BroadcastButton> {
  const part = raw.slice(partSpan.start, partSpan.end);
  const match = BUTTON.exec(part);
  const rawLabel = match?.[1]?.trim();
  const target = match?.[2];
  if (!rawLabel || !target) return { ok: false, error: `«${part}» не похоже на «Текст - ссылка».` };

  const labelStart = partSpan.start;
  const labelEnd = partSpan.start + rawLabel.length;
  const leadingEmoji = customEmojis.find(
    (entity) => entity.offset === labelStart && entity.offset + entity.length <= labelEnd,
  );
  const text = leadingEmoji ? raw.slice(leadingEmoji.offset + leadingEmoji.length, labelEnd).trim() : rawLabel;
  if (!text) {
    return { ok: false, error: 'рядом с премиум-эмодзи нужен текст кнопки.' };
  }
  if (text.length > MAX_TEXT_LENGTH) {
    return { ok: false, error: `текст кнопки длиннее ${MAX_TEXT_LENGTH} символов.` };
  }

  const icon = leadingEmoji ? { iconCustomEmojiId: leadingEmoji.custom_emoji_id } : {};
  if (target === SHOP_TARGET) return { ok: true, value: { kind: 'web_app', text, url: webAppUrl, ...icon } };
  const appId = APP_TARGET.exec(target)?.[1];
  if (appId) return { ok: true, value: { kind: 'web_app', text, url: `${webAppUrl}#/apps/${appId}`, ...icon } };
  if (buttonUrl.safeParse(target).success) return { ok: true, value: { kind: 'url', text, url: target, ...icon } };
  return { ok: false, error: `«${target}» не ссылка. Подходят https://, tg://, shop и app:ID.` };
}
