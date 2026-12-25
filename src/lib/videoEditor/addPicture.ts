import type { CanvasSource } from 'mediabunny';

const TRY_AGAIN_MS = 40;
const MAX_TRIES = 50;

/**
 * Sends the canvas to a video. Safari on iPads and iPhones runs out of room for pictures for a moment,
 * and has it again once the encoder is done with the ones before.
 */
export const addPicture = async (source: CanvasSource, timestamp: number, duration: number): Promise<void> => {
  for (let tries = 1; ; tries += 1) {
    try {
      await source.add(timestamp, duration);
      return;
    } catch (error) {
      const isFull = error instanceof DOMException && error.name === 'InvalidStateError' && /no frame/i.test(error.message);
      if (!isFull || tries === MAX_TRIES) {
        throw error;
      }
      await new Promise((resolve) => window.setTimeout(resolve, TRY_AGAIN_MS));
    }
  }
};
