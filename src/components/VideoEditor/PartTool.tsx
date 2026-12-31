import { useEffect, useLayoutEffect, useRef, type MouseEvent, type ReactNode } from 'react';
import { SquareDashedMousePointer, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { usePageText } from '@/i18n/usePageText';
import type { Point } from '@/lib/videoEditor/behind';
import { arrive, RISE, RISE_MS, useRise } from '@/lib/motion';
import { Chips } from './controls';
import { ToolList, type HintedTool } from './ToolTabs';

/** Where someone tapped in the preview, from 0 to 1, and when that picture shows. */
export interface PartTap extends Point {
  time: number;
}

interface PartOverlayProps {
  tapped: PartTap | null;
  getTime: () => number;
  subscribeTime: (onTime: (time: number) => void) => () => void;
  onTap: (tap: PartTap | null) => void;
  /** Missing when it's clear what to do. */
  hint?: string;
}

/** Lies over the video while someone chooses a part of it. */
export const PartOverlay = ({ tapped, getTime, subscribeTime, onTap, hint }: PartOverlayProps) => {
  const { t } = usePageText();
  // Another picture has something else at that place
  useEffect(() => {
    if (!tapped) {
      return;
    }
    const check = (time: number) => {
      if (time !== tapped.time) {
        onTap(null);
      }
    };
    check(getTime());
    return subscribeTime(check);
  }, [getTime, onTap, subscribeTime, tapped]);
  const tap = (event: MouseEvent<HTMLElement>) => {
    const { left, top, width, height } = event.currentTarget.getBoundingClientRect();
    onTap({ x: (event.clientX - left) / width, y: (event.clientY - top) / height, time: getTime() });
  };
  return (
    <div className="absolute inset-0 z-20">
      <div data-part-picker onClick={tap} className="absolute inset-0 cursor-crosshair touch-manipulation" />
      {tapped ? (
        <span aria-hidden className="pointer-events-none absolute h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white bg-sky-600 shadow motion-safe:animate-in motion-safe:zoom-in" style={{ left: `${tapped.x * 100}%`, top: `${tapped.y * 100}%` }} />
      ) : hint && (
        <p role="status" className="pointer-events-none absolute inset-x-2 bottom-2 mx-auto w-fit rounded-md bg-slate-950/85 px-3 py-1.5 text-center text-[13px] font-semibold text-white">
          {t(hint)}
        </p>
      )}
    </div>
  );
};

interface PartPanelProps {
  isTapped: boolean;
  onAgain: () => void;
  /** What can be done with what was tapped. */
  tools: HintedTool[];
  /** These work without a tap, because something was chosen before. */
  chosen: HintedTool[];
}

export const PartPanel = ({ isTapped, onAgain, tools, chosen }: PartPanelProps) => {
  const { t } = usePageText();
  if (isTapped) {
    return (
      <>
        <div className="flex h-11 items-center gap-2 border-b border-slate-200 dark:border-slate-800">
          <SquareDashedMousePointer className="h-[19px] w-[19px] shrink-0 text-[#2a6396] dark:text-[#86b8e0]" strokeWidth={1.75} aria-hidden />
          <h2 className="min-w-0 flex-1 truncate text-sm font-bold">{t('What did you tap?')}</h2>
          <Button variant="ghost" className="-mr-2 h-11 px-2.5 text-[13px]" onClick={onAgain}>
            {t('Pick again')}
          </Button>
        </div>
        <ToolList tools={tools} />
      </>
    );
  }
  return (
    <>
      <div className="flex flex-col items-center gap-2 px-2 py-4 text-center [[data-sideways]_&]:py-2.5">
        <SquareDashedMousePointer className="h-7 w-7 text-[#2a6396] dark:text-[#86b8e0]" strokeWidth={1.75} aria-hidden />
        <h2 className="text-[15px] font-bold leading-tight">{t('Tap it in the video')}</h2>
        <p className="max-w-60 text-[13px] leading-snug text-slate-600 dark:text-slate-400">{t('A person, a thing or a color. What you change is only for that.')}</p>
      </div>
      {chosen.length > 0 && <ToolList tools={chosen} />}
    </>
  );
};

export type PartSide = 'light' | 'color';

interface PartValuesProps {
  title: string;
  /** Missing for a color, which has nothing else to change. */
  side?: PartSide;
  onSide: (side: PartSide) => void;
  onAgain: () => void;
  onRemove: () => void;
  children: ReactNode;
}

/** The light and the color of what was tapped. */
export const PartValues = ({ title, side, onSide, onAgain, onRemove, children }: PartValuesProps) => {
  const { t } = usePageText();
  const ref = useRef<HTMLDivElement>(null);
  const valuesRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => arrive(ref.current, { opacity: 0, transform: 'translateY(20px)' }, { duration: RISE_MS, easing: RISE }), []);
  useRise(valuesRef, side ?? '');
  return (
    <div ref={ref} className="space-y-2.5 pb-3">
      <div className="flex h-11 items-center gap-1 border-b border-slate-200 dark:border-slate-800">
        <h2 className="min-w-0 flex-1 truncate text-sm font-bold">{t(title)}</h2>
        <Button variant="icon-ghost" size="icon" className="h-11 w-11" aria-label={t('Remove these changes')} title={t('Remove these changes')} onClick={onRemove}>
          <Trash2 />
        </Button>
        <Button variant="ghost" className="-mr-2 h-11 px-2.5 text-[13px]" onClick={onAgain}>
          {t('Pick another')}
        </Button>
      </div>
      {side && <Chips<PartSide> label={t('What changes')} items={[{ value: 'light', name: t('Light') }, { value: 'color', name: t('New color') }]} value={side} onChange={onSide} />}
      <div ref={valuesRef} className="space-y-2.5">
        {children}
      </div>
    </div>
  );
};
