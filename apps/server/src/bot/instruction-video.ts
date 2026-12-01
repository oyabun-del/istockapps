import { fileURLToPath } from 'node:url';
import { existsSync } from 'node:fs';
import { InputFile, type Bot } from 'grammy';

const CAPTION = 'Видеоинструкция по установке приложения';
const BUNDLED_PATH = fileURLToPath(new URL('../assets/instruction.mp4', import.meta.url));
const PATH = existsSync(BUNDLED_PATH) ? BUNDLED_PATH : fileURLToPath(new URL('../../assets/instruction.mp4', import.meta.url));

export class InstructionVideo {
  private fileId?: string;
  private uploading?: Promise<string>;

  constructor(private readonly transport: {
    upload(chatId: number): Promise<string>;
    sendId(chatId: number, id: string): Promise<void>;
  }) {}

  async send(chatId: number): Promise<void> {
    if (this.fileId) return this.transport.sendId(chatId, this.fileId);
    if (this.uploading) {
      await this.uploading.catch(() => undefined);
      return this.send(chatId);
    }
    this.uploading = this.transport.upload(chatId);
    try {
      this.fileId = await this.uploading;
    } finally {
      this.uploading = undefined;
    }
  }
}

export function createInstructionVideo(bot: Bot): InstructionVideo {
  return new InstructionVideo({
    async upload(chatId) {
      const sent = await bot.api.sendVideo(chatId, new InputFile(PATH), { caption: CAPTION, supports_streaming: true });
      return sent.video.file_id;
    },
    async sendId(chatId, id) {
      await bot.api.sendVideo(chatId, id, { caption: CAPTION, supports_streaming: true });
    },
  });
}
