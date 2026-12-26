import { startsBar, type BeatMark } from '@/lib/videoEditor/beatCuts';
import { toSeconds, toTicks } from '@/lib/videoEditor/types';
import { formatTime } from './formatTime';

export const RULER_HEIGHT = 26;
const STEPS = [0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600];
const MIN_LABEL_GAP = 64;
/** Beats closer together than this would only be a gray line, so then just the bars show. In pixels. */
const MIN_BEAT_GAP = 5;

/** Draws the times along the top. Left is where the timeline's start is, in pixels. */
export const drawRuler = (canvas: HTMLCanvasElement, width: number, left: number, pixelsPerSecond: number, beatMarks: BeatMark[]): void => {
  const context = canvas.getContext('2d');
  if (!context || width === 0) {
    return;
  }
  const density = window.devicePixelRatio || 1;
  if (canvas.width !== Math.round(width * density)) {
    canvas.width = Math.round(width * density);
    canvas.height = Math.round(RULER_HEIGHT * density);
  }
  context.setTransform(density, 0, 0, density, 0, 0);
  context.clearRect(0, 0, width, RULER_HEIGHT);
  const { color, fontFamily } = getComputedStyle(canvas);
  context.fillStyle = color;
  context.font = `500 11px ${fontFamily}`;
  context.textAlign = 'center';
  context.textBaseline = 'middle';

  const step = STEPS.find((seconds) => seconds * pixelsPerSecond >= MIN_LABEL_GAP) ?? STEPS[STEPS.length - 1];
  const first = Math.max(0, Math.floor(-left / pixelsPerSecond / step));
  for (let mark = first; mark * step * pixelsPerSecond + left < width + MIN_LABEL_GAP; mark += 1) {
    const x = left + mark * step * pixelsPerSecond;
    const seconds = mark * step;
    context.fillText(seconds < 60 ? `${seconds}s` : formatTime(toTicks(seconds)), x, RULER_HEIGHT / 2);
    [0.25, 0.5, 0.75].forEach((part) => {
      context.beginPath();
      context.arc(x + part * step * pixelsPerSecond, RULER_HEIGHT / 2, 1, 0, Math.PI * 2);
      context.fill();
    });
  }

  const [one, two] = beatMarks;
  const gap = one && two ? toSeconds(two.time - one.time) * pixelsPerSecond : 0;
  beatMarks.forEach((mark) => {
    const x = left + toSeconds(mark.time) * pixelsPerSecond;
    const isBar = startsBar(mark);
    if (x > -1 && x < width && (isBar || gap >= MIN_BEAT_GAP) && gap * 4 >= MIN_BEAT_GAP) {
      const height = isBar ? 6 : 3;
      context.fillRect(Math.round(x), RULER_HEIGHT - height, 1, height);
    }
  });
};
