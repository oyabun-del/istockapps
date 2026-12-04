import type { Message } from 'grammy/types';
import { describe, expect, it } from 'vitest';
import { contentCustomEmojiCount, extractBroadcastContent, extractBroadcastEntities } from './broadcast-content.js';

function msg(fields: Record<string, unknown>): Message {
  return {
    message_id: 1,
    date: 0,
    chat: { id: 7, type: 'private', first_name: 'Admin' },
    ...fields,
  } as unknown as Message;
}

describe('extractBroadcastEntities', () => {
  it('preserves formatting and custom emoji entities verbatim and strips auto-parsed entities', () => {
    const entities = extractBroadcastEntities([
      { type: 'custom_emoji', offset: 0, length: 2, custom_emoji_id: '5368324170671202286' },
      { type: 'bold', offset: 3, length: 6 },
      { type: 'italic', offset: 3, length: 6 },
      { type: 'underline', offset: 10, length: 4 },
      { type: 'strikethrough', offset: 15, length: 3 },
      { type: 'spoiler', offset: 19, length: 5 },
      { type: 'blockquote', offset: 25, length: 10 },
      { type: 'expandable_blockquote', offset: 36, length: 12 },
      { type: 'code', offset: 49, length: 4 },
      { type: 'pre', offset: 54, length: 10, language: 'ts' },
      { type: 'text_link', offset: 65, length: 4, url: 'https://example.com' },
      {
        type: 'text_mention',
        offset: 70,
        length: 5,
        user: { id: 42, is_bot: false, first_name: 'Ivan', username: 'ivan' },
      },
      { type: 'date_time', offset: 76, length: 8, unix_time: 1_770_000_000, date_time_format: 'dT' },
      { type: 'url', offset: 85, length: 12 },
      { type: 'mention', offset: 98, length: 5 },
      { type: 'hashtag', offset: 104, length: 4 },
    ]);

    expect(entities).toEqual([
      { type: 'custom_emoji', offset: 0, length: 2, custom_emoji_id: '5368324170671202286' },
      { type: 'bold', offset: 3, length: 6 },
      { type: 'italic', offset: 3, length: 6 },
      { type: 'underline', offset: 10, length: 4 },
      { type: 'strikethrough', offset: 15, length: 3 },
      { type: 'spoiler', offset: 19, length: 5 },
      { type: 'blockquote', offset: 25, length: 10 },
      { type: 'expandable_blockquote', offset: 36, length: 12 },
      { type: 'code', offset: 49, length: 4 },
      { type: 'pre', offset: 54, length: 10, language: 'ts' },
      { type: 'text_link', offset: 65, length: 4, url: 'https://example.com' },
      {
        type: 'text_mention',
        offset: 70,
        length: 5,
        user: { id: 42, is_bot: false, first_name: 'Ivan', username: 'ivan' },
      },
      { type: 'date_time', offset: 76, length: 8, unix_time: 1_770_000_000, date_time_format: 'dT' },
    ]);
  });
});

describe('extractBroadcastContent', () => {
  it('extracts text messages with custom emojis, formatting and link preview option', () => {
    const content = extractBroadcastContent(
      msg({
        text: '🔥 Скидки сегодня',
        entities: [
          { type: 'custom_emoji', offset: 0, length: 2, custom_emoji_id: '5368324170671202286' },
          { type: 'bold', offset: 3, length: 6 },
        ],
        link_preview_options: { is_disabled: true },
      }),
    );

    expect(content).toEqual({
      kind: 'text',
      text: '🔥 Скидки сегодня',
      entities: [
        { type: 'custom_emoji', offset: 0, length: 2, custom_emoji_id: '5368324170671202286' },
        { type: 'bold', offset: 3, length: 6 },
      ],
      linkPreviewDisabled: true,
    });
    expect(contentCustomEmojiCount(content)).toBe(1);
  });

  it('extracts photo using the highest resolution size and preserves caption entities and flags', () => {
    const content = extractBroadcastContent(
      msg({
        photo: [
          { file_id: 'small', file_unique_id: 's', width: 90, height: 90 },
          { file_id: 'large', file_unique_id: 'l', width: 1280, height: 720 },
        ],
        caption: '⭐ Новинка',
        caption_entities: [
          { type: 'custom_emoji', offset: 0, length: 1, custom_emoji_id: '111' },
          { type: 'spoiler', offset: 2, length: 7 },
        ],
        has_media_spoiler: true,
        show_caption_above_media: true,
      }),
    );

    expect(content).toEqual({
      kind: 'photo',
      fileId: 'large',
      caption: '⭐ Новинка',
      captionEntities: [
        { type: 'custom_emoji', offset: 0, length: 1, custom_emoji_id: '111' },
        { type: 'spoiler', offset: 2, length: 7 },
      ],
      hasSpoiler: true,
      showCaptionAboveMedia: true,
    });
    expect(contentCustomEmojiCount(content)).toBe(1);
  });

  it('prefers animation over document when Telegram sends both on GIF messages', () => {
    const content = extractBroadcastContent(
      msg({
        animation: { file_id: 'gif_1', file_unique_id: 'g1', width: 320, height: 240, duration: 2 },
        document: { file_id: 'doc_shadow', file_unique_id: 'd1' },
        caption: 'GIF',
      }),
    );

    expect(content).toEqual({ kind: 'animation', fileId: 'gif_1', caption: 'GIF' });
  });

  it.each([
    ['video', { video: { file_id: 'v1' }, caption: 'Видео' }, { kind: 'video', fileId: 'v1', caption: 'Видео' }],
    ['document', { document: { file_id: 'd1' }, caption: 'Файл' }, { kind: 'document', fileId: 'd1', caption: 'Файл' }],
    ['audio', { audio: { file_id: 'a1' }, caption: 'Трек' }, { kind: 'audio', fileId: 'a1', caption: 'Трек' }],
    ['voice', { voice: { file_id: 'vo1' } }, { kind: 'voice', fileId: 'vo1' }],
    ['video_note', { video_note: { file_id: 'vn1' } }, { kind: 'video_note', fileId: 'vn1' }],
    ['sticker', { sticker: { file_id: 'st1' } }, { kind: 'sticker', fileId: 'st1' }],
  ])('extracts %s messages', (_label, fields, expected) => {
    expect(extractBroadcastContent(msg(fields))).toEqual(expected);
  });

  it('returns null for rare message types so the adapter falls back to copyMessage', () => {
    expect(extractBroadcastContent(msg({ location: { latitude: 55.7, longitude: 37.6 } }))).toBeNull();
    expect(contentCustomEmojiCount(null)).toBe(0);
  });
});
