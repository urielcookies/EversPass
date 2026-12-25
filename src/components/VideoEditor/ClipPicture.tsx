import { memo, useEffect, useRef, useSyncExternalStore } from 'react';
import { range } from 'lodash-es';
import { STRIP_COLUMNS } from '@/lib/videoEditor/media';
import { PEAKS_PER_SECOND, toSeconds, type Media } from '@/lib/videoEditor/types';

/** Long clips are drawn in pieces, because browsers limit how wide a canvas can be. */
export const PIECE_WIDTH = 512;
const SOUND_HEIGHT = 14;
const BAR_WIDTH = 3;

const pictures = new WeakMap<Blob, Promise<ImageBitmap>>();

const loadStrip = (strip: Blob): Promise<ImageBitmap> => {
  const loaded = pictures.get(strip) ?? createImageBitmap(strip);
  pictures.set(strip, loaded);
  return loaded;
};

const watchTheme = (onChange: () => void): (() => void) => {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
  return () => observer.disconnect();
};
const isDark = (): boolean => document.documentElement.classList.contains('dark');

interface PieceProps {
  media: Media;
  /** Seconds into the file where the clip begins. */
  offset: number;
  pixelsPerSecond: number;
  height: number;
  index: number;
  width: number;
}

const Piece = memo(({ media, offset, pixelsPerSecond, height, index, width }: PieceProps) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const isInDark = useSyncExternalStore(watchTheme, isDark);
  const { strip, stripCount = 1, peaks, duration, kind } = media;

  useEffect(() => {
    let isCurrent = true;
    const draw = async () => {
      const picture = strip && (await loadStrip(strip).catch(() => null));
      const canvas = canvasRef.current;
      const context = canvas?.getContext('2d');
      if (!isCurrent || !canvas || !context) {
        return;
      }
      const density = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(width * density);
      canvas.height = Math.round(height * density);
      context.scale(density, density);
      const left = index * PIECE_WIDTH;

      if (picture) {
        const cellWidth = picture.width / Math.min(stripCount, STRIP_COLUMNS);
        const cellHeight = picture.height / Math.ceil(stripCount / STRIP_COLUMNS);
        const tileWidth = (height * cellWidth) / cellHeight;
        for (let tile = Math.floor(left / tileWidth); tile * tileWidth < left + width; tile += 1) {
          const time = offset + ((tile + 0.5) * tileWidth) / pixelsPerSecond;
          const cell = Math.min(stripCount - 1, Math.max(0, Math.floor((time / toSeconds(duration)) * stripCount)));
          context.drawImage(
            picture,
            (cell % STRIP_COLUMNS) * cellWidth,
            Math.floor(cell / STRIP_COLUMNS) * cellHeight,
            cellWidth,
            cellHeight,
            tile * tileWidth - left,
            0,
            tileWidth + 0.5,
            height,
          );
        }
      }

      if (peaks) {
        const isMusic = kind === 'music';
        const tallest = isMusic ? height - 20 : SOUND_HEIGHT - 2;
        if (!isMusic) {
          context.fillStyle = 'rgb(19 22 19 / 0.5)';
          context.fillRect(0, height - SOUND_HEIGHT, width, SOUND_HEIGHT);
        }
        context.fillStyle = isMusic ? getComputedStyle(canvas).color : '#fcfcf8';
        range(0, width, BAR_WIDTH).forEach((x) => {
          const from = (offset + (left + x) / pixelsPerSecond) * PEAKS_PER_SECOND;
          const to = from + (BAR_WIDTH / pixelsPerSecond) * PEAKS_PER_SECOND;
          let loudest = 0;
          for (let place = Math.floor(from); place < Math.max(to, Math.floor(from) + 1); place += 1) {
            loudest = Math.max(loudest, peaks[place] ?? 0);
          }
          const bar = Math.max(1, (loudest / 255) * tallest);
          context.fillRect(x, height - 1 - bar, BAR_WIDTH - 1, bar);
        });
      }
    };
    void draw();
    return () => {
      isCurrent = false;
    };
  }, [duration, height, index, isInDark, kind, offset, peaks, pixelsPerSecond, strip, stripCount, width]);

  return <canvas ref={canvasRef} className="absolute top-0 h-full" style={{ left: index * PIECE_WIDTH, width }} />;
});
Piece.displayName = 'Piece';

interface ClipPictureProps {
  media: Media;
  offset: number;
  pixelsPerSecond: number;
  width: number;
  height: number;
  /** The part that is on screen, in pixels from the clip's left edge. */
  from: number;
  to: number;
}

/** What is in a clip: its pictures, and how loud it is. */
const ClipPicture = ({ media, offset, pixelsPerSecond, width, height, from, to }: ClipPictureProps) => {
  const first = Math.max(0, Math.floor(from / PIECE_WIDTH));
  const last = Math.min(Math.ceil(width / PIECE_WIDTH), Math.ceil(to / PIECE_WIDTH));
  return range(first, Math.max(first, last)).map((index) => (
    <Piece
      key={index}
      media={media}
      offset={offset}
      pixelsPerSecond={pixelsPerSecond}
      height={height}
      index={index}
      width={Math.min(PIECE_WIDTH, width - index * PIECE_WIDTH)}
    />
  ));
};

export default ClipPicture;
