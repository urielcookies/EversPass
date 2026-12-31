import { useEffect, useMemo, useRef } from 'react';
import { usePageText } from '@/i18n/usePageText';
import { prefersLessMotion } from '@/lib/preferences';
import { drawCaption, getCaptionMoment, getShownCaption, type CaptionMoment } from '@/lib/videoEditor/captionArt';
import { CAPTION_STYLES, getCaptionStyle, getStyleOf } from '@/lib/videoEditor/captions';
import { isFontLoaded, loadFont } from '@/lib/videoEditor/fonts';
import { toTicks, type CaptionLook, type CaptionMoves } from '@/lib/videoEditor/types';
import { cn } from '@/lib/utils';

export type StyledLook = CaptionLook & { style: string };

/** The frame it's drawn for, like a wide video. */
const FRAME = { width: 960, height: 540 };
/** Seconds for each word of the sample, and until it begins again. */
const WORD = 0.5;
const ROUND = 2.6;

/** A few words the way they look and move on the video. */
const CaptionPreview = ({ look, className }: { look: StyledLook; className?: string }) => {
  const { t } = usePageText();
  const ref = useRef<HTMLCanvasElement>(null);
  const sample = t('Use this one');

  useEffect(() => {
    const canvas = ref.current;
    const context = canvas?.getContext('2d');
    if (!canvas || !context) {
      return;
    }
    const words = sample.split(' ').map((text, index) => ({ text, start: toTicks(index * WORD), end: toTicks((index + 1) * WORD) }));
    const texts = words.map(({ text }) => text);
    const { font } = getStyleOf(look);
    const scale = Math.min(2, window.devicePixelRatio || 1);
    const isMoving = !prefersLessMotion();
    let frame = 0;
    let isGone = false;
    let isInView = false;
    let fit = 1;
    let shown = '';
    const show = (moment: CaptionMoment) => {
      const key = JSON.stringify(moment);
      const drawn = key === shown ? null : drawCaption(texts, moment, look, FRAME.width, FRAME.height);
      if (drawn) {
        shown = key;
        const [width, height] = [drawn.canvas.width * fit, drawn.canvas.height * fit];
        context.clearRect(0, 0, canvas.width, canvas.height);
        context.drawImage(drawn.canvas, (canvas.width - width) / 2, (canvas.height - height) / 2, width, height);
      }
    };
    const begin = () => {
      cancelAnimationFrame(frame);
      canvas.width = Math.round(canvas.clientWidth * scale);
      canvas.height = Math.round(canvas.clientHeight * scale);
      const sizes = texts.map((_, active) => drawCaption(texts, { active }, look, FRAME.width, FRAME.height)?.canvas);
      fit = Math.min(canvas.width / 380, ...sizes.map((size) => (size ? Math.min((canvas.width * 0.92) / size.width, (canvas.height * 0.8) / size.height) : 1)));
      shown = '';
      if (!isMoving || !isInView) {
        show({ active: 1 });
        return;
      }
      const began = performance.now();
      const step = () => {
        const time = toTicks(((performance.now() - began) / 1000) % ROUND);
        const active = Math.max(0, words.findLastIndex(({ start }) => time >= start));
        show(getCaptionMoment(look, words, active, time));
        frame = requestAnimationFrame(step);
      };
      step();
    };
    // Many of them move at once, so the ones nobody sees rest, and don't load their letters yet
    const observer = new IntersectionObserver(([entry]) => {
      isInView = entry.isIntersecting;
      begin();
      if (isInView && !isFontLoaded(font)) {
        loadFont(font).then(
          () => !isGone && begin(),
          () => undefined,
        );
      }
    });
    observer.observe(canvas);
    return () => {
      isGone = true;
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [look, sample]);

  return <canvas ref={ref} aria-hidden className={cn('block w-full', className)} />;
};

const CARD = 'overflow-hidden rounded-md border border-slate-700 bg-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sky-500';
const CHOSEN = 'border-amber-400 ring-1 ring-inset ring-amber-400';
const GRID = 'grid grid-cols-[repeat(auto-fill,minmax(max(7rem,min(50%-0.25rem,11rem)),1fr))] gap-2';

const StyleButton = ({ id, isChosen, onChoose }: { id: string; isChosen: boolean; onChoose: () => void }) => {
  const { t } = usePageText();
  const look = useMemo(() => ({ style: id }), [id]);
  const name = t(getCaptionStyle(id).name);
  return (
    <button type="button" aria-label={name} title={name} aria-pressed={isChosen} onClick={onChoose} className={cn(CARD, isChosen && CHOSEN)}>
      <CaptionPreview look={look} className="h-[4.5rem]" />
    </button>
  );
};

/** Finished styles, each with its own letters, colors and movement. */
export const ReadyCaptions = ({ style, onChoose }: { style: string; onChoose: (style: string) => void }) => {
  const { t } = usePageText();
  return (
    <div role="group" aria-label={t('Ready made')} className={GRID}>
      {CAPTION_STYLES.map(({ id }) => (
        <StyleButton key={id} id={id} isChosen={id === style} onChoose={() => onChoose(id)} />
      ))}
    </div>
  );
};

const MOVE_NAMES: Record<CaptionMoves, string> = { whole: 'All at once', words: 'Word after word', typed: 'Letter by letter', pop: 'Pops' };

const MoveButton = ({ look, moves, isChosen, onChoose }: { look: StyledLook; moves: CaptionMoves; isChosen: boolean; onChoose: () => void }) => {
  const { t } = usePageText();
  const moving = useMemo(() => ({ ...look, moves }), [look, moves]);
  return (
    <button type="button" aria-pressed={isChosen} onClick={onChoose} className="space-y-1.5 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500">
      <span className={cn('block', CARD, isChosen && CHOSEN)}>
        <CaptionPreview look={moving} className="h-[4.5rem]" />
      </span>
      <span className="block">{t(MOVE_NAMES[moves])}</span>
    </button>
  );
};

/** How the words come. */
export const CaptionMovesPicker = ({ look, onChoose }: { look: StyledLook; onChoose: (moves: CaptionMoves) => void }) => {
  const { t } = usePageText();
  const chosen = getShownCaption(look).moves;
  // With one word at a time, these two are the same
  const isSingle = getStyleOf(look).active === 'only';
  const choices = (Object.keys(MOVE_NAMES) as CaptionMoves[]).filter((moves) => !(isSingle && moves === 'words'));
  return (
    <div role="group" aria-label={t('Moves')} className={GRID}>
      {choices.map((moves) => (
        <MoveButton key={moves} look={look} moves={moves} isChosen={moves === chosen || (isSingle && moves === 'whole' && chosen === 'words')} onChoose={() => onChoose(moves)} />
      ))}
    </div>
  );
};
