import { GrammyError, type Bot } from 'grammy';
import { describe, expect, it, vi } from 'vitest';
import { classifyCopyError, createBroadcastTelegram, toInlineKeyboard } from './broadcast-adapter.js';

function apiError(code: number, description: string, retryAfter?: number): GrammyError {
  const parameters = retryAfter === undefined ? undefined : { retry_after: retryAfter };
  return new GrammyError('call failed', { ok: false, error_code: code, description, parameters }, 'copyMessage', {});
}

const SOURCE = { chatId: 7, messageId: 900 };

describe('classifyCopyError', () => {
  it.each([
    [apiError(429, 'Too Many Requests: retry after 5', 5), { kind: 'retry', afterMs: 5000 }],
    [apiError(403, 'Forbidden: bot was blocked by the user'), { kind: 'blocked' }],
    [apiError(403, 'Forbidden: user is deactivated'), { kind: 'blocked' }],
    [apiError(400, 'Bad Request: message to copy not found'), { kind: 'source_missing' }],
    [apiError(400, 'Bad Request: chat not found'), { kind: 'failed', reason: 'Bad Request: chat not found' }],
    [apiError(502, 'Bad Gateway'), { kind: 'unavailable', reason: 'Bad Gateway' }],
    [apiError(401, 'Unauthorized'), { kind: 'unavailable', reason: 'Unauthorized' }],
    [apiError(404, 'Not Found'), { kind: 'unavailable', reason: 'Not Found' }],
    [new Error('socket hang up'), { kind: 'unavailable', reason: 'socket hang up' }],
  ])('maps %s', (error, outcome) => {
    expect(classifyCopyError(error)).toEqual(outcome);
  });
});

describe('toInlineKeyboard', () => {
  it('builds url, web_app and callback buttons row by row', () => {
    const keyboard = toInlineKeyboard([
      [
        { kind: 'url', text: 'Канал', url: 'https://t.me/c' },
        { kind: 'web_app', text: 'Магазин', url: 'https://shop.example.com' },
      ],
      [{ kind: 'callback', text: 'Стоп', data: 'bc:stop:1' }],
    ]);

    expect(keyboard?.inline_keyboard).toEqual([
      [
        { text: 'Канал', url: 'https://t.me/c' },
        { text: 'Магазин', web_app: { url: 'https://shop.example.com' } },
      ],
      [{ text: 'Стоп', callback_data: 'bc:stop:1' }],
    ]);
  });

  it('includes icon_custom_emoji_id on broadcast buttons when set', () => {
    const keyboard = toInlineKeyboard([
      [
        { kind: 'url', text: 'Канал', url: 'https://t.me/c', iconCustomEmojiId: '5368324170671202286' },
        { kind: 'web_app', text: 'Магазин', url: 'https://shop.example.com', iconCustomEmojiId: '999' },
      ],
    ]);

    expect(keyboard?.inline_keyboard).toEqual([
      [
        { text: 'Канал', url: 'https://t.me/c', icon_custom_emoji_id: '5368324170671202286' },
        { text: 'Магазин', web_app: { url: 'https://shop.example.com' }, icon_custom_emoji_id: '999' },
      ],
    ]);
  });

  it('sends no keyboard for no buttons', () => {
    expect(toInlineKeyboard([])).toBeUndefined();
    expect(toInlineKeyboard(undefined)).toBeUndefined();
  });
});

describe('createBroadcastTelegram', () => {
  it('sends text messages directly with custom_emoji and formatting entities and no parse_mode', async () => {
    const entities = [
      { type: 'custom_emoji' as const, offset: 0, length: 2, custom_emoji_id: '5368324170671202286' },
      { type: 'bold' as const, offset: 3, length: 6 },
    ];
    const sendMessage = vi.fn().mockResolvedValue({ message_id: 10, entities });
    const telegram = createBroadcastTelegram({ api: { sendMessage } } as unknown as Bot);

    const outcome = await telegram.copy(
      42,
      { source: SOURCE, content: { kind: 'text', text: '🔥 Скидки', entities, linkPreviewDisabled: true } },
      [[{ kind: 'url', text: 'Канал', url: 'https://t.me/c', iconCustomEmojiId: '777' }]],
    );

    expect(outcome).toEqual({ kind: 'sent' });
    expect(sendMessage).toHaveBeenCalledWith(42, '🔥 Скидки', {
      entities,
      link_preview_options: { is_disabled: true },
      reply_markup: expect.objectContaining({
        inline_keyboard: [[{ text: 'Канал', url: 'https://t.me/c', icon_custom_emoji_id: '777' }]],
      }),
    });
    expect(sendMessage.mock.calls[0]?.[2]).not.toHaveProperty('parse_mode');
  });

  it('sends media directly with caption_entities, spoiler and caption position options', async () => {
    const captionEntities = [{ type: 'custom_emoji' as const, offset: 0, length: 2, custom_emoji_id: '123' }];
    const sendPhoto = vi.fn().mockResolvedValue({ message_id: 11, caption_entities: captionEntities });
    const sendVideo = vi.fn().mockResolvedValue({ message_id: 12 });
    const sendAnimation = vi.fn().mockResolvedValue({ message_id: 13 });
    const sendDocument = vi.fn().mockResolvedValue({ message_id: 14 });
    const sendAudio = vi.fn().mockResolvedValue({ message_id: 15 });
    const sendVoice = vi.fn().mockResolvedValue({ message_id: 16 });
    const sendVideoNote = vi.fn().mockResolvedValue({ message_id: 17 });
    const sendSticker = vi.fn().mockResolvedValue({ message_id: 18 });
    const telegram = createBroadcastTelegram({
      api: { sendPhoto, sendVideo, sendAnimation, sendDocument, sendAudio, sendVoice, sendVideoNote, sendSticker },
    } as unknown as Bot);

    expect(
      await telegram.copy(
        42,
        {
          source: SOURCE,
          content: {
            kind: 'photo',
            fileId: 'photo_1',
            caption: '🔥 Фото',
            captionEntities,
            hasSpoiler: true,
            showCaptionAboveMedia: true,
          },
        },
        [],
      ),
    ).toEqual({ kind: 'sent' });
    expect(sendPhoto).toHaveBeenCalledWith(42, 'photo_1', {
      caption: '🔥 Фото',
      caption_entities: captionEntities,
      has_spoiler: true,
      show_caption_above_media: true,
      reply_markup: undefined,
    });
    expect(sendPhoto.mock.calls[0]?.[2]).not.toHaveProperty('parse_mode');

    await telegram.copy(42, { source: SOURCE, content: { kind: 'video', fileId: 'v1', caption: 'V' } }, []);
    await telegram.copy(42, { source: SOURCE, content: { kind: 'animation', fileId: 'a1' } }, []);
    await telegram.copy(42, { source: SOURCE, content: { kind: 'document', fileId: 'd1', caption: 'D' } }, []);
    await telegram.copy(42, { source: SOURCE, content: { kind: 'audio', fileId: 'au1' } }, []);
    await telegram.copy(42, { source: SOURCE, content: { kind: 'voice', fileId: 'vo1' } }, []);
    await telegram.copy(42, { source: SOURCE, content: { kind: 'video_note', fileId: 'vn1' } }, []);
    await telegram.copy(42, { source: SOURCE, content: { kind: 'sticker', fileId: 'st1' } }, []);

    expect(sendVideo).toHaveBeenCalledWith(42, 'v1', { caption: 'V', reply_markup: undefined });
    expect(sendAnimation).toHaveBeenCalledWith(42, 'a1', { reply_markup: undefined });
    expect(sendDocument).toHaveBeenCalledWith(42, 'd1', { caption: 'D', reply_markup: undefined });
    expect(sendAudio).toHaveBeenCalledWith(42, 'au1', { reply_markup: undefined });
    expect(sendVoice).toHaveBeenCalledWith(42, 'vo1', { reply_markup: undefined });
    expect(sendVideoNote).toHaveBeenCalledWith(42, 'vn1', { reply_markup: undefined });
    expect(sendSticker).toHaveBeenCalledWith(42, 'st1', { reply_markup: undefined });
  });

  it('flags customEmojiDropped when Telegram strips custom_emoji from text, caption or buttons', async () => {
    const entities = [{ type: 'custom_emoji' as const, offset: 0, length: 2, custom_emoji_id: '5368324170671202286' }];
    const sendMessage = vi
      .fn()
      .mockResolvedValueOnce({ message_id: 1 })
      .mockResolvedValueOnce({
        message_id: 2,
        entities,
        reply_markup: { inline_keyboard: [[{ text: 'Канал', url: 'https://t.me/c' }]] },
      });
    const telegram = createBroadcastTelegram({ api: { sendMessage } } as unknown as Bot);

    expect(
      await telegram.copy(42, { source: SOURCE, content: { kind: 'text', text: '🔥 Привет', entities } }, []),
    ).toEqual({ kind: 'sent', customEmojiDropped: true });

    expect(
      await telegram.copy(
        42,
        { source: SOURCE, content: { kind: 'text', text: '🔥 Привет', entities } },
        [[{ kind: 'url', text: 'Канал', url: 'https://t.me/c', iconCustomEmojiId: '777' }]],
      ),
    ).toEqual({ kind: 'sent', customEmojiDropped: true });
  });

  it('falls back to copyMessage when content is null', async () => {
    const copyMessage = vi.fn().mockResolvedValue({ message_id: 1 });
    const telegram = createBroadcastTelegram({ api: { copyMessage } } as unknown as Bot);

    const outcome = await telegram.copy(
      42,
      { source: SOURCE, content: null },
      [[{ kind: 'url', text: 'Канал', url: 'https://t.me/c' }]],
    );

    expect(outcome).toEqual({ kind: 'sent' });
    expect(copyMessage).toHaveBeenCalledWith(42, 7, 900, {
      reply_markup: expect.objectContaining({ inline_keyboard: [[{ text: 'Канал', url: 'https://t.me/c' }]] }),
    });
    expect(await telegram.copy(42, { source: null, content: null }, [])).toEqual({ kind: 'source_missing' });
  });

  it('turns API errors into outcomes instead of throwing', async () => {
    const copyMessage = vi.fn().mockRejectedValue(apiError(403, 'Forbidden: bot was blocked by the user'));
    const sendMessage = vi.fn().mockRejectedValue(apiError(429, 'Too Many Requests', 3));
    const telegram = createBroadcastTelegram({ api: { copyMessage, sendMessage } } as unknown as Bot);

    expect(await telegram.copy(42, { source: SOURCE, content: null }, [])).toEqual({ kind: 'blocked' });
    expect(await telegram.copy(42, { source: SOURCE, content: { kind: 'text', text: 'hi' } }, [])).toEqual({
      kind: 'retry',
      afterMs: 3000,
    });
  });

  it('sends and edits HTML, ignoring an edit that changes nothing', async () => {
    const sendMessage = vi.fn().mockResolvedValue(undefined);
    const editMessageText = vi
      .fn()
      .mockRejectedValueOnce(apiError(400, 'Bad Request: message is not modified'))
      .mockRejectedValueOnce(apiError(400, 'Bad Request: message to edit not found'));
    const telegram = createBroadcastTelegram({ api: { sendMessage, editMessageText } } as unknown as Bot);

    await telegram.sendText(7, '<b>hi</b>');
    await expect(telegram.editText(7, 1, 'same')).resolves.toBeUndefined();
    await expect(telegram.editText(7, 1, 'gone')).rejects.toThrow(GrammyError);

    expect(sendMessage.mock.calls[0]?.[2]).toMatchObject({ parse_mode: 'HTML', reply_markup: undefined });
  });
});
