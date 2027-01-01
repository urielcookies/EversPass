import type { Dimensions } from './crop';
import { isRawImage, type EditorImage } from './rawDecoder';
import type { Patch } from './spots';
import { averageInto, LINEAR, readPixels } from './surroundings';

/** A small copy of the photo that a blurred background is made from. */
export interface Backdrop extends Dimensions {
  /** Red, green and blue in linear light, and nothing. */
  data: Float32Array;
}

export interface BackdropReader {
  /** Only worked out again when these change. */
  read: (patches: Patch[]) => Backdrop;
}

/** One size for every copy of a photo, so the preview and the download are blurred the same. */
const EDGE = 1024;

/** Costs nothing until it is read, because most photos never use it. */
export const createBackdrop = (image: EditorImage): BackdropReader => {
  let whole: Backdrop | null = null;
  let result: { patches: Patch[]; backdrop: Backdrop } | null = null;

  const readWhole = (): Backdrop => {
    const scale = Math.min(1, EDGE / Math.max(image.width, image.height));
    const size = { width: Math.max(1, Math.round(image.width * scale)), height: Math.max(1, Math.round(image.height * scale)) };
    const data = new Float32Array(size.width * size.height * 4);
    readPixels(image, size, (index, red, green, blue) => data.set([red, green, blue], index * 4));
    return { ...size, data };
  };

  return {
    read: (patches) => {
      if (result && (result.patches === patches || (result.patches.length === 0 && patches.length === 0))) {
        return result.backdrop;
      }
      whole ??= readWhole();
      let backdrop = whole;
      if (patches.length > 0) {
        const data = whole.data.slice();
        backdrop = { ...whole, data };
        patches.forEach(({ x, y, width, height, healed }) => {
          averageInto(
            backdrop,
            { data: healed, width, height, channels: isRawImage(image) ? 3 : 4, x, y },
            image,
            isRawImage(image) ? (value) => (value / 65535) * image.gain : (value) => LINEAR[value],
            (index, red, green, blue) => data.set([red, green, blue], index * 4),
          );
        });
      }
      result = { patches, backdrop };
      return backdrop;
    },
  };
};
