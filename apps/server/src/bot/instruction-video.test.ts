import { expect, it, vi } from 'vitest';
import { InstructionVideo } from './instruction-video.js';

it('uploads the supplied clip once and reuses the Telegram file ID for future requests', async () => {
  const uploaded = vi.fn().mockResolvedValue('telegram-video-id');
  const sendId = vi.fn().mockResolvedValue(undefined);
  const clip = new InstructionVideo({ upload: uploaded, sendId });
  await clip.send(101);
  await clip.send(202);
  expect(uploaded).toHaveBeenCalledExactlyOnceWith(101);
  expect(sendId).toHaveBeenCalledExactlyOnceWith(202, 'telegram-video-id');
});
