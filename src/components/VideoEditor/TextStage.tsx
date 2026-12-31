import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode, type Ref } from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { LayoutTemplate } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { usePageText } from '@/i18n/usePageText';
import { getFontAt } from '@/lib/videoEditor/fonts';
import { READY_TITLES } from '@/lib/videoEditor/readyTitles';
import { chooseReady } from '@/lib/videoEditor/textStyle';
import { drawTitle, getDesignOf, getLook, getTitleDesign, loadTitleFonts, type DrawnTitle, type TitleDesign } from '@/lib/videoEditor/titles';
import type { Place, TextAlign, TitleText } from '@/lib/videoEditor/types';
import { cn } from '@/lib/utils';
import { FontRow } from './FontPicker';
import ReadyMade, { useSample } from './ReadyMade';
import { useFreeScreen } from './TitleWriter';

interface TextStageProps {
  /** A title that is there already, or null for a new one. */
  text: TitleText | null;
  /** The frame's width divided by its height. */
  ratio: number;
  usedFonts: readonly string[];
  /** The preview, which shows the words while someone writes them. */
  getCanvas: () => HTMLCanvasElement | null;
  /** Puts the words in the preview, and says where they are. */
  onDraft: (text: TitleText) => Place;
  /** What can be added with one tap. */
  children?: ReactNode;
  onSave: (text: TitleText) => void;
  onClose: () => void;
}

const NEW_TITLE: TitleText = { title: '', subtitle: '', design: 'basic', color: '#ffffff' };
/** The words are measured for a frame of this size. */
const SHORT_SIDE = 720;

type Row = NonNullable<DrawnTitle['words']>['rows'][number];

interface FieldProps {
  ref?: Ref<HTMLTextAreaElement>;
  label: string;
  value: string;
  line: TitleDesign['title'];
  row: Row;
  /** Words that only show what it's for, so the first letter replaces them. */
  isSample: boolean;
  padding: number;
  align: TextAlign;
  scale: number;
  /** Nothing is under it, so there's room for lines to come. */
  isLast: boolean;
  onFocus: () => void;
  onChange: (value: string) => void;
}

/** The preview draws the letters. This one is invisible over them, so the cursor is where the next letter goes. */
const WordsField = ({ ref, label, value, line, row, padding, align, scale, isSample, isLast, onFocus, onChange }: FieldProps) => {
  const toUnits = (part: number): string => `${part * 100 * scale}cqmin`;
  const room = line.spacing * row.size;
  const sides: Record<TextAlign, CSSProperties> = {
    left: { left: toUnits(padding) },
    middle: { left: '50%', transform: 'translateX(-50%)', paddingLeft: toUnits(room) },
    // The room after the last letter counts for the browser, but not for the preview
    right: { right: toUnits(padding - room) },
  };
  return (
    <textarea
      ref={ref}
      value={value}
      onChange={(event) => onChange(event.target.value)}
      onFocus={(event) => {
        onFocus();
        if (isSample) {
          event.target.select();
        }
      }}
      // A tap puts the cursor somewhere after the focus
      onClick={(event) => isSample && event.currentTarget.select()}
      placeholder={label}
      aria-label={label}
      autoComplete="off"
      spellCheck={false}
      className="absolute resize-none overflow-hidden border-0 bg-transparent p-0 text-transparent caret-amber-400 placeholder:text-white/60 selection:bg-sky-400/40 focus:outline-none"
      style={{
        ...sides[align],
        top: toUnits(row.top),
        // As wide as words get, or its lines would break somewhere else. The last bit is for rounding
        width: toUnits(row.widest + 2 * room + 0.002),
        height: isLast ? `calc(100% + ${toUnits(row.size * 2)})` : toUnits(row.size * row.leading * (row.count + 1)),
        font: getFontAt(line, `${toUnits(row.size)}/${row.leading}`),
        letterSpacing: `${line.spacing}em`,
        textAlign: align === 'middle' ? 'center' : align,
        textTransform: line.isUpper ? 'uppercase' : 'none',
        fontKerning: 'none',
        fontVariantLigatures: 'none',
      }}
    />
  );
};

/** Next to a mouse there's no keyboard on the screen, so only the preview is covered. */
const usePreviewArea = (): CSSProperties | null => {
  const [area, setArea] = useState<CSSProperties | null>(null);
  useEffect(() => {
    const preview = document.querySelector('[data-editor-area]')?.parentElement;
    if (!preview || !window.matchMedia('(pointer: fine)').matches) {
      return;
    }
    const measure = () => {
      const { left, top, width, height } = preview.getBoundingClientRect();
      setArea({ left, top, width, height });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(preview);
    window.addEventListener('resize', measure);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, []);
  return area;
};

/** Writing a title right on the video. */
const TextStage = ({ text, ratio, usedFonts, getCanvas, onDraft, children, onSave, onClose }: TextStageProps) => {
  const { t } = usePageText();
  const [draft, setDraft] = useState(text ?? NEW_TITLE);
  const [place, setPlace] = useState<Place | null>(null);
  const [hasFonts, setHasFonts] = useState(false);
  const [isChoosing, setIsChoosing] = useState(false);
  const getSample = useSample();
  const free = useFreeScreen();
  const area = usePreviewArea();
  const firstRef = useRef<HTMLTextAreaElement>(null);
  const pictureRef = useRef<HTMLCanvasElement>(null);
  const onDraftRef = useRef(onDraft);
  onDraftRef.current = onDraft;
  const update = (change: Partial<TitleText>) => setDraft((current) => ({ ...current, ...change }));

  const isEmpty = !draft.title.trim() && !draft.subtitle.trim();
  const label = t('Write your title');
  /** Old titles have a smaller line of their own. New ones get another line with Enter. */
  const hasSecond = Boolean(text?.subtitle) || getTitleDesign(draft.design).isReady === true;
  const drawn = useMemo<DrawnTitle | null>(() => {
    const [width, height] = ratio >= 1 ? [SHORT_SIDE * ratio, SHORT_SIDE] : [SHORT_SIDE, SHORT_SIDE / ratio];
    return drawTitle({ ...draft, title: draft.title.trim() ? draft.title : label }, Math.round(width), Math.round(height));
    // The fonts change how wide the words are
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft, hasFonts, label, ratio]);

  useEffect(() => {
    let isCurrent = true;
    setPlace(onDraftRef.current(draft));
    setHasFonts(false);
    void loadTitleFonts(draft).then(() => isCurrent && setHasFonts(true));
    return () => {
      isCurrent = false;
    };
  }, [draft]);

  // The same picture as the preview, larger or smaller
  useEffect(() => {
    let frame = 0;
    const copy = () => {
      const [from, to] = [getCanvas(), pictureRef.current];
      if (from?.width && to) {
        if (to.width !== from.width || to.height !== from.height) {
          Object.assign(to, { width: from.width, height: from.height });
        }
        to.getContext('2d')?.drawImage(from, 0, 0);
      }
      frame = requestAnimationFrame(copy);
    };
    copy();
    return () => cancelAnimationFrame(frame);
  }, [getCanvas]);

  const design = getDesignOf(draft);
  const { align } = getLook(draft);
  const { rows = [], padding = 0 } = drawn?.words ?? {};
  const titleRow = rows.find(({ isTitle }) => isTitle);
  const secondRow = rows.find(({ isTitle }) => !isTitle);
  const usualRow = (top: number, size: number): Row => ({ isTitle: false, top, size, widest: 0.88 * Math.max(1, ratio), leading: 1.12, count: 1 });
  // Without words, it waits next to the title
  const waiting = usualRow(design.isSecondFirst ? -design.subtitle.size : ((drawn?.height ?? 0) / Math.min(1, ratio)) - padding / 2, design.subtitle.size);
  const samples = READY_TITLES.map(getSample);
  const common = { padding, align, scale: place?.size ?? 1, onFocus: () => setIsChoosing(false) };

  return (
    <DialogPrimitive.Root open onOpenChange={(isOpen) => !isOpen && onClose()}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className={cn('fixed inset-0 z-[70]', area ? 'bg-slate-950/50' : 'bg-slate-950')} />
        <DialogPrimitive.Content
          aria-describedby={undefined}
          onOpenAutoFocus={(event) => {
            // The keyboard only opens while the tap is still going on
            event.preventDefault();
            const field = firstRef.current;
            field?.focus();
            field?.setSelectionRange(field.value.length, field.value.length);
          }}
          // A tap next to it shouldn't lose the words
          onInteractOutside={(event) => event.preventDefault()}
          style={area ?? free.place}
          className={cn('fixed z-[70] flex flex-col overflow-hidden bg-slate-950 text-white focus:outline-none', !area && 'inset-x-0 pt-[env(safe-area-inset-top)]')}
        >
          <DialogPrimitive.Title className="sr-only">{text ? t('Edit the title') : t('Add a title')}</DialogPrimitive.Title>
          <div className="flex shrink-0 items-center justify-between px-3 py-2">
            <Button type="button" variant="ghost" className="h-10 rounded-full px-3 text-slate-300 hover:bg-white/10 hover:text-white" onClick={onClose}>
              {t('Cancel')}
            </Button>
            <Button type="button" variant="ghost" className="h-10 rounded-full bg-slate-100 px-5 font-semibold text-slate-950 hover:bg-white hover:text-slate-950" disabled={isEmpty} onClick={() => onSave({ ...draft, title: draft.title.trim() })}>
              {t('Done')}
            </Button>
          </div>
          <div className="flex min-h-0 flex-1 items-center justify-center px-3 [container-type:size]">
            <div
              className="relative overflow-hidden rounded-md [container-type:size]"
              style={{ width: `min(100cqw, ${100 * ratio}cqh)`, aspectRatio: ratio }}
              // Anywhere on the video goes on writing
              onMouseDown={(event) => {
                if (!(event.target instanceof HTMLTextAreaElement)) {
                  event.preventDefault();
                  firstRef.current?.focus();
                }
              }}
            >
              <canvas ref={pictureRef} aria-hidden className="absolute inset-0 h-full w-full" />
              {/* The keyboard needs a field from the start, also before there is a place for it */}
              <div
                className="absolute"
                style={{
                  left: `${(place?.x ?? 0.5) * 100}%`,
                  top: `${(place?.y ?? 0.5) * 100}%`,
                  width: `${(drawn?.width ?? 0) * (place?.size ?? 1) * 100}%`,
                  height: `${(drawn?.height ?? 0) * (place?.size ?? 1) * 100}%`,
                  transform: `translate(-50%, -50%) rotate(${place?.turn ?? 0}deg)`,
                }}
              >
                <WordsField ref={firstRef} label={label} value={draft.title} line={design.title} row={titleRow ?? usualRow(0, design.title.size)} isSample={samples.some(({ title }) => title === draft.title)} isLast={!hasSecond} onChange={(title) => update({ title })} {...common} />
                {hasSecond && <WordsField label={t('Second line')} value={draft.subtitle} line={design.subtitle} row={secondRow ?? waiting} isSample={samples.some(({ subtitle }) => subtitle === draft.subtitle)} isLast onChange={(subtitle) => update({ subtitle })} {...common} />}
              </div>
            </div>
          </div>
          {isChoosing ? (
            <div className="shrink-0 px-4 pb-4 pt-3">
              <ReadyMade design={draft.design} onChoose={(ready) => setDraft(chooseReady(draft, ready, getSample))} />
            </div>
          ) : (
            <div className="shrink-0 space-y-2 py-2.5">
              <div className="flex items-center">
                {!text && (
                  <Button
                    type="button"
                    variant="ghost"
                    className="ml-3 h-11 shrink-0 gap-1.5 rounded-md bg-slate-800 px-3 text-white hover:bg-slate-700 hover:text-white"
                    onClick={() => {
                      // The keyboard makes room for them
                      (document.activeElement as HTMLElement | null)?.blur();
                      setIsChoosing(true);
                    }}
                  >
                    <LayoutTemplate className="h-4 w-4" aria-hidden />
                    {t('Ready made')}
                  </Button>
                )}
                <div className="min-w-0 flex-1">
                  <FontRow value={draft.font} usual={getTitleDesign(draft.design).title.font} used={usedFonts} onChange={(font) => update({ font })} />
                </div>
              </div>
              {isEmpty && children && <div className="px-3">{children}</div>}
            </div>
          )}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
};

export default TextStage;
