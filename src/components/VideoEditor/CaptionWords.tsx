import { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Download, Play } from 'lucide-react';
import EditorDialog from '@/components/Editor/EditorDialog';
import { Button } from '@/components/ui/button';
import { usePageText } from '@/i18n/usePageText';
import { downloadBlob } from '@/lib/editor/download';
import { editCaption, getCaptionLines, moveCaption, writeSrt, type CaptionLine } from '@/lib/videoEditor/captions';
import type { Timeline } from '@/lib/videoEditor/types';
import { cn } from '@/lib/utils';
import { formatTime } from './formatTime';
import type { ChangeTimeline } from './useTimelineHistory';

interface CaptionWordsProps {
  timeline: Timeline;
  name: string;
  /** Shows the time of each one, and makes a file for other apps. */
  isPro: boolean;
  onChange: ChangeTimeline;
  onDone: () => void;
  onListen: (time: number) => void;
  /** The one to begin with. */
  startId?: string;
  /** Shows the moment of the one someone tapped. */
  onGo?: (line: CaptionLine) => void;
  onClose: () => void;
}

const STEP = 0.1;
const getText = ({ words }: CaptionLine): string => words.map(({ text }) => text).join(' ');

/** Every caption as text, because a speech model always gets a few words wrong. */
const CaptionWords = ({ timeline, name, isPro, onChange, onDone, onListen, startId, onGo, onClose }: CaptionWordsProps) => {
  const { t } = usePageText();
  /** What someone is writing. The caption changes when they leave the field, so the ones after it don't jump around. */
  const [draft, setDraft] = useState<{ id: string; text: string } | null>(null);
  const lines = getCaptionLines(timeline);
  const startRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    // The window takes the focus first
    const frame = requestAnimationFrame(() => {
      startRef.current?.focus({ preventScroll: true });
      startRef.current?.scrollIntoView({ block: 'center' });
    });
    return () => cancelAnimationFrame(frame);
  }, []);

  const save = (line: CaptionLine) => {
    if (draft?.id === line.id && draft.text.trim() !== getText(line)) {
      onChange((current) => editCaption(current, line, draft.text));
      onDone();
    }
    setDraft(null);
  };
  const move = (line: CaptionLine, seconds: number) => {
    onChange((current) => moveCaption(current, line, seconds), `caption-${line.id}`);
    onDone();
  };

  return (
    <EditorDialog title={t('Edit the words')} description={t('Fix what it misheard. An empty line takes that caption away.')} onClose={onClose}>
      <ul className="-mx-1 max-h-[56dvh] space-y-1.5 overflow-y-auto px-1 [scrollbar-width:thin]">
        {lines.map((line) => {
          const time = formatTime(line.start, true);
          return (
            <li key={line.id} className={cn('flex items-center gap-1.5 rounded-md', draft?.id === line.id && 'bg-amber-500/15 dark:bg-amber-300/15')}>
              <Button variant="ghost" className="h-10 shrink-0 gap-1 px-2 text-xs tabular-nums" onClick={() => onListen(line.start)} aria-label={t('Play from {time}', { time })}>
                <Play className="!size-3 fill-current" />
                {time}
              </Button>
              <input
                ref={line.id === startId ? startRef : undefined}
                value={draft?.id === line.id ? draft.text : getText(line)}
                onFocus={() => {
                  setDraft({ id: line.id, text: getText(line) });
                  onGo?.(line);
                }}
                onChange={(event) => setDraft({ id: line.id, text: event.target.value })}
                onBlur={() => save(line)}
                onKeyDown={(event) => event.key === 'Enter' && event.currentTarget.blur()}
                aria-label={t('Caption at {time}', { time })}
                className="h-10 min-w-0 flex-1 rounded-md border border-slate-300 bg-white px-2.5 text-base focus:outline-none focus:ring-2 focus:ring-sky-500 dark:border-slate-700 dark:bg-slate-950 sm:text-sm"
              />
              {isPro && (
                <span className="flex shrink-0">
                  <Button variant="ghost" size="icon" className="h-10 w-7" onClick={() => move(line, -STEP)} aria-label={t('Earlier')} title={t('Earlier')}>
                    <ChevronLeft className="!size-4" />
                  </Button>
                  <Button variant="ghost" size="icon" className="h-10 w-7" onClick={() => move(line, STEP)} aria-label={t('Later')} title={t('Later')}>
                    <ChevronRight className="!size-4" />
                  </Button>
                </span>
              )}
            </li>
          );
        })}
      </ul>
      {isPro && (
        <Button variant="secondary-cta" className="h-11 w-full" onClick={() => downloadBlob(new Blob([writeSrt(timeline)], { type: 'application/x-subrip' }), `${name.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'captions'}.srt`)}>
          <Download />
          {t('Save as an SRT file')}
        </Button>
      )}
      <Button variant="primary-cta" className="h-11 w-full" onClick={onClose}>
        {t('Done')}
      </Button>
    </EditorDialog>
  );
};

export default CaptionWords;
