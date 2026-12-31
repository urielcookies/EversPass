import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { clamp } from 'lodash-es';
import { Plus, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { usePageText } from '@/i18n/usePageText';
import { getFont } from '@/lib/videoEditor/fonts';
import { getDesignOf, isDark, loadTitleFonts, type TitleDesign } from '@/lib/videoEditor/titles';
import type { TitleText } from '@/lib/videoEditor/types';
import { glideWithKeyboard } from '@/lib/useKeyboardRoom';
import { cn } from '@/lib/utils';

interface TitleWriterProps {
  /** A title that is there already, or null for a new one. */
  text: TitleText | null;
  /** What the preview shows right now, behind the words. */
  picture: HTMLCanvasElement | null;
  /** What can be added with one tap. */
  children?: ReactNode;
  onSave: (text: TitleText) => void;
  onClose: () => void;
}

const NEW_TITLE: TitleText = { title: '', subtitle: '', design: 'basic', color: '#ffffff' };
/** In pixels. The words are the largest thing on the little screen that the keyboard leaves. */
const LETTERS = { title: 34, subtitle: 18 };
const SMALL_LETTERS = { title: 22, subtitle: 13 };
/** Some keyboards leave less than this, which is only enough for one row. */
const ENOUGH_HEIGHT = 135;
/** Of that row. Safari can say that only 20 pixels are left, but a little more shows. */
const ROW = { min: 28, max: 44 };

/** What the keyboard leaves of the screen. Only the browser knows where that is. */
export const useFreeScreen = (): { place: CSSProperties; row: number; isTight: boolean } => {
  const [free, setFree] = useState<{ top: number; height: number } | null>(null);
  useEffect(() => {
    const view = window.visualViewport;
    if (!view) {
      return;
    }
    const measure = () => setFree({ top: view.offsetTop, height: view.height });
    measure();
    view.addEventListener('resize', measure);
    view.addEventListener('scroll', measure);
    return () => {
      view.removeEventListener('resize', measure);
      view.removeEventListener('scroll', measure);
    };
  }, []);
  const row = clamp(free?.height ?? ROW.max, ROW.min, ROW.max);
  const place = free ? { top: free.top, height: Math.max(free.height, row) } : { top: 0, height: '100dvh' };
  return { place: { ...place, ...glideWithKeyboard('top', 'height') }, row, isTight: free !== null && free.height < ENOUGH_HEIGHT };
};

const getLineStyle = ({ font, weight, spacing, isUpper }: TitleDesign['title'], size: number): CSSProperties => ({
  font: getFont({ font, weight }, size),
  lineHeight: 1.15,
  letterSpacing: `${spacing}em`,
  textTransform: isUpper ? 'uppercase' : undefined,
});

const copyPicture = (picture: HTMLCanvasElement | null): HTMLCanvasElement | null => {
  if (!picture?.width) {
    return null;
  }
  const copy = document.createElement('canvas');
  copy.width = picture.width;
  copy.height = picture.height;
  copy.getContext('2d')?.drawImage(picture, 0, 0);
  return copy;
};

const WORDS_CLASS = 'w-full resize-none border-0 bg-transparent p-0 text-center text-white caret-amber-400 placeholder:text-white/60 focus:outline-none';

/** Writing a title on a phone that is held sideways: nothing but the words, over the picture they go on. */
const TitleWriter = ({ text, picture, children, onSave, onClose }: TitleWriterProps) => {
  const { t } = usePageText();
  const [draft, setDraft] = useState(text ?? NEW_TITLE);
  const [hasSecond, setHasSecond] = useState(draft.subtitle !== '');
  const [, setHasFonts] = useState(false);
  const { place, row, isTight } = useFreeScreen();
  const rowStyle = { height: row };
  const letters = isTight ? SMALL_LETTERS : LETTERS;
  const firstRef = useRef<HTMLTextAreaElement>(null);
  const isEmpty = !draft.title.trim() && !draft.subtitle.trim();
  const design = getDesignOf(draft);
  const paint = { color: draft.color, textShadow: isDark(draft.color) ? '0 0 3px white, 0 0 10px white' : '0 1px 6px rgb(0 0 0 / 0.8)' };

  useEffect(() => void loadTitleFonts(draft).then(() => setHasFonts(true)), [draft]);
  // The preview only has its picture right now, before the window is there
  const behind = useMemo(() => copyPicture(picture), [picture]);
  const showPicture = useCallback(
    (canvas: HTMLCanvasElement | null) => {
      if (canvas && behind) {
        canvas.width = behind.width;
        canvas.height = behind.height;
        canvas.getContext('2d')?.drawImage(behind, 0, 0);
      }
    },
    [behind],
  );

  return (
    <DialogPrimitive.Root open onOpenChange={(isOpen) => !isOpen && onClose()}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-[70] bg-slate-950" />
        <DialogPrimitive.Content
          aria-describedby={undefined}
          onOpenAutoFocus={(event) => {
            // The keyboard only opens while the tap is still going on
            event.preventDefault();
            firstRef.current?.focus();
          }}
          // The picture belongs to it too, and a tap there shouldn't lose the words
          onInteractOutside={(event) => event.preventDefault()}
          style={place}
          className="fixed inset-x-0 z-[70] overflow-hidden bg-slate-950 text-white focus:outline-none"
        >
          {!isTight && <canvas ref={showPicture} aria-hidden className="absolute inset-0 h-full w-full object-contain opacity-45" />}
          <form
            className={cn('relative flex h-full pl-[max(1rem,env(safe-area-inset-left))] pr-[max(1rem,env(safe-area-inset-right))]', isTight ? 'items-start gap-2' : 'flex-col gap-1 pb-2 pt-2')}
            onSubmit={(event) => {
              event.preventDefault();
              if (!isEmpty) {
                onSave(draft);
              }
            }}
          >
            <div className={isTight ? 'contents' : 'flex shrink-0 items-center gap-2'}>
              <Button type="button" variant="ghost" size="icon" style={rowStyle} className="w-11 shrink-0 text-white hover:bg-white/10 hover:text-white" aria-label={t('Close')} onClick={onClose}>
                <X />
              </Button>
              <DialogPrimitive.Title className={isTight ? 'sr-only' : 'min-w-0 flex-1 truncate text-sm font-semibold'}>{text ? t('Edit the title') : t('Add a title')}</DialogPrimitive.Title>
              {!hasSecond && (
                <Button
                  type="button"
                  variant="ghost"
                  style={rowStyle}
                  className="order-2 shrink-0 px-3 text-white hover:bg-white/10 hover:text-white"
                  // The words keep the focus until the second line takes it, or the keyboard would close
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => setHasSecond(true)}
                >
                  <Plus />
                  <span className={isTight ? 'sr-only' : undefined}>{t('Second line')}</span>
                </Button>
              )}
              <Button type="submit" variant="primary-cta" style={rowStyle} className="order-3 shrink-0 px-5" disabled={isEmpty}>
                {t('Done')}
              </Button>
            </div>
            <div style={isTight ? { minHeight: row } : undefined} className={cn('flex flex-1 flex-col overflow-y-auto [scrollbar-width:none]', isTight ? 'order-1 max-h-full min-w-0' : 'min-h-0')}>
              {/* Centered like this, a long title can still be scrolled to its start */}
              <div className="my-auto">
                <textarea
                  ref={firstRef}
                  value={draft.title}
                  onChange={(event) => setDraft({ ...draft, title: event.target.value })}
                  placeholder={t('Write your title')}
                  aria-label={t('Title')}
                  rows={1}
                  maxLength={120}
                  autoComplete="off"
                  className={`${WORDS_CLASS} block [field-sizing:content]`}
                  style={{ ...getLineStyle(design.title, letters.title), ...paint }}
                />
                {hasSecond && (
                  <input
                    value={draft.subtitle}
                    onChange={(event) => setDraft({ ...draft, subtitle: event.target.value })}
                    placeholder={t('Date, place or name')}
                    aria-label={t('Date, place or name')}
                    autoFocus
                    autoComplete="off"
                    className={cn(WORDS_CLASS, 'block', !isTight && 'mt-1')}
                    style={{ ...getLineStyle(design.subtitle, letters.subtitle), ...paint }}
                  />
                )}
              </div>
            </div>
            {!isTight && children}
          </form>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
};

export default TitleWriter;
