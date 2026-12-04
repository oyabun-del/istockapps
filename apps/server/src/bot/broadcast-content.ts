import type { Message, MessageEntity } from 'grammy/types';
import type { BroadcastContent, BroadcastEntity } from '../domain/models.js';

const SIMPLE_FORMATTING_TYPES = new Set([
  'bold',
  'italic',
  'underline',
  'strikethrough',
  'spoiler',
  'blockquote',
  'expandable_blockquote',
  'code',
] as const);

type SimpleFormattingType = Extract<
  BroadcastEntity['type'],
  'bold' | 'italic' | 'underline' | 'strikethrough' | 'spoiler' | 'blockquote' | 'expandable_blockquote' | 'code'
>;

function isSimpleFormattingType(type: string): type is SimpleFormattingType {
  return SIMPLE_FORMATTING_TYPES.has(type as SimpleFormattingType);
}

/** Keeps formatting and custom emoji entities verbatim (UTF-16 offsets/lengths); drops auto-parsed ones. */
export function extractBroadcastEntities(entities: readonly MessageEntity[] | undefined): BroadcastEntity[] {
  if (!entities || entities.length === 0) return [];
  const result: BroadcastEntity[] = [];
  for (const entity of entities) {
    if (isSimpleFormattingType(entity.type)) {
      result.push({ type: entity.type, offset: entity.offset, length: entity.length });
    } else if (entity.type === 'pre') {
      result.push({
        type: 'pre',
        offset: entity.offset,
        length: entity.length,
        ...(entity.language ? { language: entity.language } : {}),
      });
    } else if (entity.type === 'text_link') {
      result.push({ type: 'text_link', offset: entity.offset, length: entity.length, url: entity.url });
    } else if (entity.type === 'text_mention') {
      result.push({
        type: 'text_mention',
        offset: entity.offset,
        length: entity.length,
        user: {
          id: entity.user.id,
          is_bot: entity.user.is_bot,
          first_name: entity.user.first_name,
          ...(entity.user.last_name !== undefined ? { last_name: entity.user.last_name } : {}),
          ...(entity.user.username !== undefined ? { username: entity.user.username } : {}),
        },
      });
    } else if (entity.type === 'custom_emoji') {
      result.push({
        type: 'custom_emoji',
        offset: entity.offset,
        length: entity.length,
        custom_emoji_id: entity.custom_emoji_id,
      });
    } else if (entity.type === 'date_time') {
      result.push({
        type: 'date_time',
        offset: entity.offset,
        length: entity.length,
        unix_time: entity.unix_time,
        date_time_format: entity.date_time_format,
      });
    }
  }
  return result;
}

function captionFields(message: Message): { caption?: string; captionEntities?: BroadcastEntity[] } {
  if (message.caption === undefined) return {};
  const captionEntities = extractBroadcastEntities(message.caption_entities);
  return {
    caption: message.caption,
    ...(captionEntities.length > 0 ? { captionEntities } : {}),
  };
}

function visualMediaFields(message: Message): {
  caption?: string;
  captionEntities?: BroadcastEntity[];
  hasSpoiler?: boolean;
  showCaptionAboveMedia?: boolean;
} {
  return {
    ...captionFields(message),
    ...(message.has_media_spoiler ? { hasSpoiler: true } : {}),
    ...(message.show_caption_above_media ? { showCaptionAboveMedia: true } : {}),
  };
}

/**
 * Extracts a self-contained snapshot of a Telegram message for direct send* delivery.
 * Returns null for uncommon message kinds (poll, location, contact, etc.) so callers fall back to copyMessage.
 */
export function extractBroadcastContent(message: Message): BroadcastContent | null {
  if (message.photo && message.photo.length > 0) {
    const largest = message.photo[message.photo.length - 1]!;
    return { kind: 'photo', fileId: largest.file_id, ...visualMediaFields(message) };
  }
  // Telegram includes `document` on GIF/animation messages; check `animation` before `document`.
  if (message.animation) {
    return { kind: 'animation', fileId: message.animation.file_id, ...visualMediaFields(message) };
  }
  if (message.video) {
    return { kind: 'video', fileId: message.video.file_id, ...visualMediaFields(message) };
  }
  if (message.document) {
    return { kind: 'document', fileId: message.document.file_id, ...captionFields(message) };
  }
  if (message.audio) {
    return { kind: 'audio', fileId: message.audio.file_id, ...captionFields(message) };
  }
  if (message.voice) {
    return { kind: 'voice', fileId: message.voice.file_id, ...captionFields(message) };
  }
  if (message.video_note) {
    return { kind: 'video_note', fileId: message.video_note.file_id };
  }
  if (message.sticker) {
    return { kind: 'sticker', fileId: message.sticker.file_id };
  }
  if (message.text !== undefined) {
    const entities = extractBroadcastEntities(message.entities);
    return {
      kind: 'text',
      text: message.text,
      ...(entities.length > 0 ? { entities } : {}),
      ...(message.link_preview_options?.is_disabled ? { linkPreviewDisabled: true } : {}),
    };
  }
  return null;
}

export function countCustomEmojiEntities(entities: readonly { type: string }[] | undefined): number {
  if (!entities || entities.length === 0) return 0;
  let total = 0;
  for (const entity of entities) {
    if (entity.type === 'custom_emoji') total += 1;
  }
  return total;
}

export function contentCustomEmojiCount(content: BroadcastContent | null): number {
  if (!content) return 0;
  if (content.kind === 'text') return countCustomEmojiEntities(content.entities);
  if ('captionEntities' in content) return countCustomEmojiEntities(content.captionEntities);
  return 0;
}
