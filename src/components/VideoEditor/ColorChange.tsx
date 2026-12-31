import { useEffect, useRef, type MouseEvent } from 'react';
import { useStore } from '@nanostores/react';
import { atom } from 'nanostores';
import { Pipette, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { usePageText } from '@/i18n/usePageText';
import type { Point } from '@/lib/videoEditor/behind';
import { fromHex, getRisk, toHex, USUAL_SWAP } from '@/lib/videoEditor/colorSwap';
import type { Player } from '@/lib/videoEditor/player';
import { getEnd } from '@/lib/videoEditor/timeline';
import type { Clip, ColorSwap, Rgb, Timeline } from '@/lib/videoEditor/types';
import { cn } from '@/lib/utils';
import { Slider, toPercent } from './controls';

interface ColorPick {
  /** What shows until a color is chosen. */
  timeline: Timeline;
  clip: Clip;
  onPick: (color: Rgb) => void;
  /** Where someone tapped already. Without it, they are asked to. */
  at?: Point;
}

/** Someone is about to tap a color in the picture. */
export const $colorPick = atom<ColorPick | null>(null);

/** How much around the finger is averaged, as a part of the picture, so grain doesn't decide. */
const AROUND = 0.006;

const readColor = (canvas: HTMLCanvasElement, x: number, y: number): Rgb | null => {
  const radius = Math.max(1, Math.round(canvas.width * AROUND));
  const size = radius * 2 + 1;
  const small = document.createElement('canvas');
  Object.assign(small, { width: size, height: size });
  const context = small.getContext('2d', { willReadFrequently: true });
  if (!context) {
    return null;
  }
  context.drawImage(canvas, Math.round(x * canvas.width) - radius, Math.round(y * canvas.height) - radius, size, size, 0, 0, size, size);
  const { data } = context.getImageData(0, 0, size, size);
  const sum = [0, 0, 0, 0];
  data.forEach((value, index) => {
    sum[index % 4] += value;
  });
  const [red, green, blue, seen] = sum;
  // Past the edge of the picture there is nothing
  return seen > 0 ? [red / seen, green / seen, blue / seen] : null;
};

interface ColorPickerProps {
  player: Player | null;
  /** What shows the rest of the time. */
  timeline: Timeline;
  getCanvas: () => HTMLCanvasElement | null;
}

/** Lies over the picture while someone chooses a color in it. */
const Picker = ({ pick, player, timeline, getCanvas }: ColorPickerProps & { pick: ColorPick }) => {
  const { t } = usePageText();
  const latestRef = useRef(timeline);
  latestRef.current = timeline;
  const readRef = useRef<(at: Point) => void>(() => undefined);
  useEffect(() => {
    player?.pause();
    player?.setTimeline(pick.timeline);
    const time = player?.getTime() ?? 0;
    if (time < pick.clip.start || time >= getEnd(pick.clip)) {
      player?.seek(pick.clip.start);
    }
    let isCurrent = true;
    const { at } = pick;
    if (at) {
      // The color as it is without this step, which has to be drawn first
      void player?.whenDrawn().then(() => isCurrent && readRef.current(at));
    }
    return () => {
      isCurrent = false;
      player?.setTimeline(latestRef.current);
    };
  }, [pick, player]);
  useEffect(() => {
    const press = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        $colorPick.set(null);
      }
    };
    // Before the editor, which would also forget the selected clip
    window.addEventListener('keydown', press, true);
    return () => window.removeEventListener('keydown', press, true);
  }, []);
  const read = ({ x, y }: Point) => {
    const canvas = getCanvas();
    const color = canvas && readColor(canvas, x, y);
    if (color) {
      $colorPick.set(null);
      pick.onPick(color);
    }
  };
  readRef.current = read;
  const tap = (event: MouseEvent<HTMLElement>) => {
    const { left, top, width, height } = event.currentTarget.getBoundingClientRect();
    read({ x: (event.clientX - left) / width, y: (event.clientY - top) / height });
  };
  return (
    <div className="absolute inset-0 z-20">
      <div data-color-picker onClick={tap} className="absolute inset-0 cursor-crosshair touch-manipulation" />
      <div className="pointer-events-none absolute inset-x-2 top-2 flex justify-center">
        <p role="status" className="pointer-events-auto flex items-center gap-1 rounded-md bg-slate-950/85 py-0.5 pl-3 pr-1 text-[13px] font-semibold text-white">
          {t('Tap the color you want to change')}
          <button type="button" aria-label={t('Cancel')} onClick={() => $colorPick.set(null)} className="flex h-9 w-9 shrink-0 items-center justify-center rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500">
            <X className="h-4 w-4" aria-hidden />
          </button>
        </p>
      </div>
    </div>
  );
};

export const ColorPicker = (props: ColorPickerProps) => {
  const pick = useStore($colorPick);
  useEffect(() => () => $colorPick.set(null), []);
  return pick && <Picker pick={pick} {...props} />;
};

const PAINTS = [
  { name: 'White', color: '#f2f0ea' },
  { name: 'Sand', color: '#d8c3a0' },
  { name: 'Yellow', color: '#e6b93c' },
  { name: 'Terracotta', color: '#b9603f' },
  { name: 'Red', color: '#b3323a' },
  { name: 'Pink', color: '#dc9aa9' },
  { name: 'Purple', color: '#75569b' },
  { name: 'Blue', color: '#3a6ea5' },
  { name: 'Light blue', color: '#a3c7dc' },
  { name: 'Green', color: '#5f8a5a' },
  { name: 'Dark green', color: '#2f4a3c' },
  { name: 'Gray', color: '#8a8d90' },
] as const;
const RISKS = {
  gray: 'This color is almost gray, so other gray and white things can change too.',
  skin: 'This color is close to skin, so faces can change too. Choose the person first with "Only an object", and then "Everything else".',
} as const;

interface ColorChangeProps {
  swap: ColorSwap | undefined;
  strength: number;
  onPick: () => void;
  onChange: (swap: ColorSwap, group: string) => void;
  onStrength: (strength: number) => void;
  onDone: () => void;
  /** It only changes one thing, so nothing else can change along with it. */
  isInside?: boolean;
}

/** The values of a step that turns one color into another. */
const ColorChange = ({ swap, strength, onPick, onChange, onStrength, onDone, isInside }: ColorChangeProps) => {
  const { t } = usePageText();
  const paintsRef = useRef<HTMLDivElement>(null);
  const isWaiting = swap !== undefined && !swap.to;
  // On a phone, the next thing to do would be below the edge
  useEffect(() => {
    if (isWaiting) {
      paintsRef.current?.scrollIntoView({ block: 'nearest' });
    }
  }, [isWaiting]);
  if (!swap) {
    return (
      <Button variant="primary-cta" className="h-10 w-full" onClick={onPick}>
        <Pipette />
        {t('Tap a color in the picture')}
      </Button>
    );
  }
  const { from, to, reach, softness } = swap;
  const risk = isInside ? null : getRisk(from);
  const set = (change: Partial<ColorSwap>, group: string) => onChange({ ...swap, ...change }, group);
  const own = to && !PAINTS.some(({ color }) => color === toHex(to));
  return (
    <>
      <div className="flex items-center gap-2.5">
        <span role="img" aria-label={t('The old color')} className="h-10 w-10 shrink-0 rounded-md border border-slate-300 dark:border-slate-600" style={{ backgroundColor: toHex(from) }} />
        <Button variant="secondary-cta" className="h-10 min-w-0 flex-1 px-2 text-[13px]" onClick={onPick}>
          <Pipette />
          {t('Tap another color')}
        </Button>
      </div>
      {risk && <p className="text-xs text-slate-600 dark:text-slate-400">{t(RISKS[risk])}</p>}
      <p className="text-sm font-semibold">{t('The new color')}</p>
      <div ref={paintsRef} role="group" aria-label={t('The new color')} className="grid scroll-my-3 grid-cols-6 gap-2">
        {PAINTS.map(({ name, color }) => (
          <button
            key={name}
            type="button"
            aria-label={t(name)}
            title={t(name)}
            aria-pressed={to !== undefined && toHex(to) === color}
            onClick={() => {
              set({ to: fromHex(color) }, `to-${color}`);
              onDone();
            }}
            className="h-9 rounded-md border border-slate-300 ring-offset-2 ring-offset-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 aria-pressed:ring-2 aria-pressed:ring-slate-950 dark:border-slate-600 dark:ring-offset-slate-950 dark:aria-pressed:ring-white"
            style={{ backgroundColor: color }}
          />
        ))}
      </div>
      <label className="flex h-10 items-center justify-between gap-3 text-sm">
        {t('Another color')}
        <input
          type="color"
          value={toHex(to ?? from)}
          onChange={(event) => set({ to: fromHex(event.target.value) }, 'to')}
          onBlur={onDone}
          className={cn('h-9 w-14 cursor-pointer rounded border border-slate-300 bg-transparent dark:border-slate-700', own && 'ring-2 ring-slate-950 dark:ring-white')}
        />
      </label>
      <Slider label={t('Similar colors too')} value={reach} min={0} max={1} step={0.01} usual={USUAL_SWAP.reach} format={toPercent} onChange={(value) => set({ reach: value }, 'reach')} onDone={onDone} />
      <Slider label={t('Soft edge')} value={softness} min={0} max={1} step={0.01} usual={USUAL_SWAP.softness} format={toPercent} onChange={(value) => set({ softness: value }, 'soft')} onDone={onDone} />
      <Slider label={t('Strength')} value={strength} min={0} max={1} step={0.01} usual={1} format={toPercent} onChange={onStrength} onDone={onDone} />
    </>
  );
};

export default ColorChange;
