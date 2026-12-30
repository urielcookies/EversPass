import { useMemo, useRef, useState } from 'react';
import { Trash2 } from 'lucide-react';
import EditorDialog from '@/components/Editor/EditorDialog';
import { Button } from '@/components/ui/button';
import { usePageText } from '@/i18n/usePageText';
import { getTitlePlace } from '@/lib/videoEditor/layerBox';
import { loadTitleFonts } from '@/lib/videoEditor/titles';
import { addStyleTitle, applyStyle, findUsedStyle, getStyleSources, learnStyle, readMyStyles, saveMyStyles, VIDEO_STYLES, type StyledVideo, type VideoStyle } from '@/lib/videoEditor/styles';
import { createId, getTrack, getVideoClips, VIDEO_TRACK_ID } from '@/lib/videoEditor/timeline';
import { isSongFile, type Media, type Timeline } from '@/lib/videoEditor/types';
import { useGlide } from '@/lib/motion';
import { cn } from '@/lib/utils';
import { Chips } from './controls';
import { describeFit, getUsualLength, LengthChoices, SoundChoices, StyleCards, type WantedLength } from './Guide';

interface StyleDialogProps {
  timeline: Timeline;
  byId: Record<string, Media | undefined>;
  /** Asks what matters most, and leaves the rest to the style. */
  isSimple: boolean;
  /** The song's beats are still being looked for. */
  isListening: boolean;
  onApply: (video: StyledVideo) => void;
  onClose: () => void;
}

const FIELD_CLASS =
  'h-11 w-full rounded-md border border-slate-300 bg-white px-3 text-base focus:outline-none focus:ring-2 focus:ring-sky-500 dark:border-slate-700 dark:bg-slate-950';

interface SimpleStylesProps extends Omit<StyleDialogProps, 'isSimple'> {
  styles: VideoStyle[];
}

/** The same questions as for a new video. The title stays the way it is. */
const SimpleStyles = ({ timeline, byId, styles, isListening, onApply, onClose }: SimpleStylesProps) => {
  const { t } = usePageText();
  const [style, setStyle] = useState(() => findUsedStyle(timeline, styles) ?? VIDEO_STYLES[0]);
  const [sources] = useState(() => getStyleSources(timeline, byId));
  const [length, setLength] = useState<WantedLength>(() => getUsualLength(sources, byId));
  const [keepsSound, setKeepsSound] = useState(!getTrack(timeline, VIDEO_TRACK_ID)?.isMuted);
  const asksForSound = timeline.clips.some(({ mediaId }) => isSongFile(byId[mediaId])) && sources.some(({ mediaId }) => byId[mediaId]?.hasSound);
  const styled = useMemo(() => {
    const written = timeline.clips.find(({ isFromStyle, text }) => isFromStyle && text);
    const made = applyStyle(timeline, sources, byId, style, { title: '', subtitle: '', pace: 1, length, keepsSound: asksForSound && keepsSound });
    return written?.text ? { ...made, timeline: addStyleTitle(made.timeline, byId, style, written.text, written.place) } : made;
  }, [asksForSound, byId, keepsSound, length, sources, style, timeline]);
  return (
    <EditorDialog title={t('Style')} description={t('It puts your clips together again, so cuts you made yourself are replaced.')} onClose={onClose}>
      <StyleCards styles={styles} value={style.id} timeline={timeline} sources={sources} byId={byId} onChoose={setStyle} />
      <LengthChoices value={length} sources={sources} byId={byId} onChange={setLength} />
      <p role="status" className="text-sm text-slate-600 dark:text-slate-400">
        {describeFit(t, styled.unused, sources.length)}
      </p>
      {asksForSound && <SoundChoices keepsSound={keepsSound} onChange={setKeepsSound} />}
      <Button variant="primary-cta" className="h-12 w-full text-base" disabled={isListening} onClick={() => onApply(styled)}>
        {isListening ? t('Listening to your song') : t('Make my video')}
      </Button>
    </EditorDialog>
  );
};

const StyleDialog = ({ timeline, byId, isSimple, isListening, onApply, onClose }: StyleDialogProps) => {
  const { t } = usePageText();
  const written = timeline.clips.find(({ isFromStyle, text }) => isFromStyle && text)?.text;
  const [mine, setMine] = useState(readMyStyles);
  const [styleId, setStyleId] = useState(VIDEO_STYLES[0].id);
  const [title, setTitle] = useState(written?.title ?? '');
  const [subtitle, setSubtitle] = useState(written?.subtitle ?? '');
  const [pace, setPace] = useState(1);
  const [name, setName] = useState<string | null>(null);
  const [hasProblem, setHasProblem] = useState(false);
  const styles = useMemo(() => [...VIDEO_STYLES, ...mine], [mine]);
  const style = styles.find(({ id }) => id === styleId) ?? VIDEO_STYLES[0];
  const listRef = useRef<HTMLUListElement>(null);
  useGlide(listRef, mine.map(({ id }) => id).join());
  const hasSong = timeline.clips.some(({ mediaId }) => isSongFile(byId[mediaId]));

  const keep = (next: VideoStyle[]) => {
    setHasProblem(!saveMyStyles(next));
    setMine(next);
  };

  if (getVideoClips(timeline).length === 0) {
    return (
      <EditorDialog title={t('Styles')} description={t('Add your clips first. Then a style puts them together for you.')} onClose={onClose}>
        <Button variant="primary-cta" className="h-11 w-full" onClick={onClose}>
          {t('Got it')}
        </Button>
      </EditorDialog>
    );
  }

  if (isSimple) {
    return <SimpleStyles timeline={timeline} byId={byId} styles={styles} isListening={isListening} onApply={onApply} onClose={onClose} />;
  }

  return (
    <EditorDialog
      title={t('Styles')}
      description={hasSong ? t('A style puts your clips together with the song. You can change everything afterward.') : t('A style puts your clips together. Add a song first and it follows the beat too.')}
      onClose={onClose}
    >
      <ul ref={listRef} className="relative max-h-[38dvh] space-y-1.5 overflow-y-auto">
        {styles.map((item) => {
          const isMine = mine.includes(item);
          return (
            <li key={item.id} data-glide={item.id} className="flex items-stretch gap-1">
              <button
                type="button"
                aria-pressed={item.id === styleId}
                onClick={() => setStyleId(item.id)}
                className={cn(
                  'min-w-0 flex-1 rounded-md border px-3 py-2.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sky-500',
                  item.id === styleId
                    ? 'border-slate-900 bg-slate-900 text-white dark:border-slate-100 dark:bg-slate-100 dark:text-slate-950'
                    : 'border-slate-200 bg-slate-50 hover:border-slate-400 dark:border-slate-700 dark:bg-slate-950 dark:hover:border-slate-500',
                )}
              >
                <span className="block truncate text-sm font-semibold">{isMine ? item.name : t(item.name)}</span>
                <span className="block truncate text-xs opacity-75">{isMine ? t('My style') : t(item.hint)}</span>
              </button>
              {isMine && (
                <Button variant="ghost" size="icon" className="h-auto w-11" aria-label={t('Delete {name}?', { name: item.name })} onClick={() => keep(mine.filter(({ id }) => id !== item.id))}>
                  <Trash2 />
                </Button>
              )}
            </li>
          );
        })}
      </ul>
      <div className="grid grid-cols-2 gap-2">
        <input value={title} onChange={(event) => setTitle(event.target.value)} placeholder={t('Title')} aria-label={t('Title')} className={cn(FIELD_CLASS, 'font-semibold')} />
        <input value={subtitle} onChange={(event) => setSubtitle(event.target.value)} placeholder={t('Date or place')} aria-label={t('Date or place')} className={FIELD_CLASS} />
      </div>
      <Chips
        label={t('How often to cut')}
        items={[
          { value: 0.5, name: t('Slower') },
          { value: 1, name: t('Normal') },
          { value: 2, name: t('Faster') },
        ]}
        value={pace}
        onChange={setPace}
      />
      <Button variant="primary-cta" className="h-12 w-full text-base" disabled={isListening} onClick={() => void loadTitleFonts({ design: style.title }).then(() => onApply(applyStyle(timeline, getStyleSources(timeline, byId), byId, style, { title, subtitle, pace, placeTitle: getTitlePlace })))}>
        {isListening ? t('Listening to your song') : t('Make my video')}
      </Button>
      {name === null ? (
        <Button variant="ghost" className="h-11 w-full" onClick={() => setName('')}>
          {t('Save this video as my style')}
        </Button>
      ) : (
        <form
          className="flex gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (name.trim()) {
              const id = createId();
              keep([...mine, learnStyle(timeline, byId, name.trim(), id)]);
              setStyleId(id);
              setName(null);
            }
          }}
        >
          <input value={name} onChange={(event) => setName(event.target.value)} autoFocus placeholder={t('Name of your style')} aria-label={t('Name of your style')} className={FIELD_CLASS} />
          <Button type="submit" variant="secondary-cta" className="h-11 px-4" disabled={!name.trim()}>
            {t('Save')}
          </Button>
        </form>
      )}
      {hasProblem && (
        <p role="alert" className="text-sm text-red-700 dark:text-red-400">
          {t("This browser couldn't keep your style.")}
        </p>
      )}
    </EditorDialog>
  );
};

export default StyleDialog;
