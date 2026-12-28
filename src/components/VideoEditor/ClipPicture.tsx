import { memo, useEffect, useRef, useSyncExternalStore } from 'react';
import { range } from 'lodash-es';
import { getStripCell, loadStrip } from '@/lib/videoEditor/strips';
import { PEAKS_PER_SECOND, toSeconds, type Media } from '@/lib/videoEditor/types';

/** Long clips are drawn in pieces, because browsers limit how wide a canvas can be. */
export const PIECE_WIDTH = 512;
const SOUND_HEIGHT = 14;
const BAR_WIDTH = 3;

const watchTheme = (onChange: () => void): (() => void) => {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
  return () => observer.disconnect();
};
const isDark = (): boolean => document.documentElement.classList.contains('dark');

/** Which way the file goes from left to right: forward, backward, or not at all. */
type Way = 1 | 0 | -1;

interface PieceProps {
  media: Media;
  /** Seconds into the file where the clip begins. */
  offset: number;
  pixelsPerSecond: number;
  /** Where in the file it is after this many seconds, for clips that change their speed. */
  getFileSeconds?: (seconds: number) => number;
  way: Way;
  height: number;
  index: number;
  width: number;
  /** Only how loud it is, for songs and for the sound of a clip. */
  isSound: boolean;
}

const Piece = memo(({ media, offset, pixelsPerSecond, getFileSeconds, way, height, index, width, isSound }: PieceProps) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const isInDark = useSyncExternalStore(watchTheme, isDark);
  const { stripCount = 1, peaks, duration } = media;
  const strip = isSound ? undefined : media.strip;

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
      const toFile = (place: number) => getFileSeconds?.(place / pixelsPerSecond) ?? offset + (way * place) / pixelsPerSecond;

      if (picture) {
        const first = getStripCell(picture, stripCount, 0, 1);
        const tileWidth = (height * first.width) / first.height;
        for (let tile = Math.floor(left / tileWidth); tile * tileWidth < left + width; tile += 1) {
          const time = toFile((tile + 0.5) * tileWidth);
          const cell = getStripCell(picture, stripCount, time, toSeconds(duration));
          context.drawImage(picture, cell.x, cell.y, cell.width, cell.height, tile * tileWidth - left, 0, tileWidth + 0.5, height);
        }
      }

      if (peaks && way !== 0) {
        const tallest = isSound ? height - 20 : SOUND_HEIGHT - 2;
        if (!isSound) {
          context.fillStyle = 'rgb(19 22 19 / 0.5)';
          context.fillRect(0, height - SOUND_HEIGHT, width, SOUND_HEIGHT);
        }
        context.fillStyle = isSound ? getComputedStyle(canvas).color : '#fcfcf8';
        range(0, width, BAR_WIDTH).forEach((x) => {
          const [begins, ends] = [left + x, left + x + BAR_WIDTH].map((place) => toFile(place) * PEAKS_PER_SECOND);
          const [from, to] = [Math.min(begins, ends), Math.max(begins, ends)];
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
  }, [duration, getFileSeconds, height, index, isInDark, isSound, offset, peaks, pixelsPerSecond, strip, stripCount, way, width]);

  return <canvas ref={canvasRef} className="absolute top-0 h-full" style={{ left: index * PIECE_WIDTH, width }} />;
});
Piece.displayName = 'Piece';

interface ClipPictureProps {
  media: Media;
  /** Where in the file its left edge is, in seconds. */
  offset: number;
  pixelsPerSecond: number;
  getFileSeconds?: (seconds: number) => number;
  way?: Way;
  width: number;
  height: number;
  /** The part that is on screen, in pixels from the clip's left edge. */
  from: number;
  to: number;
  /** Songs always are. */
  isSound?: boolean;
}

/** What is in a clip: its pictures, and how loud it is. */
const ClipPicture = ({ media, offset, pixelsPerSecond, getFileSeconds, way = 1, width, height, from, to, isSound = media.kind === 'music' }: ClipPictureProps) => {
  const first = Math.max(0, Math.floor(from / PIECE_WIDTH));
  const last = Math.min(Math.ceil(width / PIECE_WIDTH), Math.ceil(to / PIECE_WIDTH));
  return range(first, Math.max(first, last)).map((index) => (
    <Piece
      key={index}
      media={media}
      offset={offset}
      pixelsPerSecond={pixelsPerSecond}
      getFileSeconds={getFileSeconds}
      way={way}
      height={height}
      index={index}
      width={Math.min(PIECE_WIDTH, width - index * PIECE_WIDTH)}
      isSound={isSound}
    />
  ));
};

export default ClipPicture;
