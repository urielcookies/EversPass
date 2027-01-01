import { useState } from 'react';
import { LoaderCircle, Play } from 'lucide-react';
import EditorDialog from '@/components/Editor/EditorDialog';
import { Button } from '@/components/ui/button';
import { usePageText } from '@/i18n/usePageText';
import type { OpenMedia } from '@/lib/videoEditor/media';
import { findShorterSongs, type SongPlan } from '@/lib/videoEditor/shortenSong';
import { endSongEarly, FADE_OUT, getSongPieces, joinSong } from '@/lib/videoEditor/songCuts';
import { getLength, getVideoClips } from '@/lib/videoEditor/timeline';
import { toSeconds, toTicks, type Media, type Timeline } from '@/lib/videoEditor/types';
import { Chips } from './controls';
import { formatTime } from './formatTime';

interface ShortenDialogProps {
  timeline: Timeline;
  /** One of the song's clips. */
  songId: string;
  song: Media;
  open: OpenMedia;
  /** Shows a try on the timeline. All of them together are one step to undo. */
  onTry: (timeline: Timeline) => void;
  /** Plays the moments around a time, in ticks. */
  onListen: (time: number) => void;
  onDone: () => void;
  /** Whether a try is on the timeline, which has to go again. */
  onCancel: (isTried: boolean) => void;
}

const LENGTHS = [30, 60, 90, 120, 150, 180, 210, 240, 300];

const ShortenDialog = ({ timeline, songId, song, open, onTry, onListen, onDone, onCancel }: ShortenDialogProps) => {
  const { t } = usePageText();
  /** Every try starts from the song as it was. */
  const [before] = useState(timeline);
  const seconds = toSeconds(song.duration);
  const videoLength = getVideoClips(before).length > 0 ? toSeconds(getLength(before)) : 0;
  const lengths = [
    ...(videoLength > 15 && videoLength < seconds - 5 ? [{ value: videoLength, name: t('Like my video, {time}', { time: formatTime(toTicks(videoLength)) }) }] : []),
    ...LENGTHS.filter((length) => length < seconds - 8 && length > seconds * 0.12).map((length) => ({ value: length, name: formatTime(toTicks(length)) })),
  ];
  const [wanted, setWanted] = useState<number | undefined>();
  const [isLooking, setIsLooking] = useState(false);
  const [plans, setPlans] = useState<SongPlan[] | null>(null);
  const [index, setIndex] = useState(0);
  const [times, setTimes] = useState<number[]>([]);
  const plan = plans?.[index];
  const isFaded = plans?.length === 0;
  const isListening = open.audio !== null && !song.beats;
  const start = getSongPieces(before, songId)[0]?.start ?? 0;

  const show = (next: SongPlan, place: number) => {
    const result = joinSong(before, songId, song.duration, next);
    setIndex(place);
    setTimes(result.times);
    onTry(result.timeline);
  };

  const look = async (length: number) => {
    setWanted(length);
    setIsLooking(true);
    setPlans(null);
    onTry(before);
    const found = open.audio && song.beats?.isClear ? await findShorterSongs(open.audio, song.beats, seconds, length).catch(() => []) : [];
    setPlans(found);
    setIsLooking(false);
    if (found.length > 0) {
      show(found[0], 0);
    } else {
      onTry(endSongEarly(before, songId, toTicks(length)));
    }
  };

  return (
    <EditorDialog title={t('Make it shorter')} description={t('It takes out a part that repeats. If there is none, the song ends softly.')} onClose={() => onCancel(plan !== undefined || isFaded)}>
      {!isListening && <Chips label={t('How long')} items={lengths} value={wanted} onChange={(length) => void look(length)} />}
      {(isLooking || isListening) && (
        <p role="status" className="flex items-center gap-2 text-sm">
          <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden />
          {t(isListening ? 'Listening to your song' : 'Looking for the best places')}
        </p>
      )}
      {plan && (
        <>
          <p className="text-sm">
            {t('Your song is {time} now.', { time: formatTime(toTicks(plan.length)) })} {times.length === 1 ? t('It has 1 join. Listen to it before you keep it.') : t('It has {count} joins. Listen to them before you keep it.', { count: times.length })}
          </p>
          <div className="flex flex-wrap gap-2">
            {times.map((time, place) => (
              <Button key={`${index}-${place}`} variant="secondary-cta" className="h-11 flex-1" onClick={() => onListen(time)}>
                <Play className="fill-current" />
                {t('Listen at {time}', { time: formatTime(time) })}
              </Button>
            ))}
          </div>
          {(plans?.length ?? 0) > 1 && (
            <Button variant="ghost" className="h-11 w-full" onClick={() => plans && show(plans[(index + 1) % plans.length], (index + 1) % plans.length)}>
              {t('Try another spot')} ({index + 1}/{plans?.length})
            </Button>
          )}
        </>
      )}
      {isFaded && wanted !== undefined && (
        <>
          <p className="text-sm">{t('Your song ends softly at {time}.', { time: formatTime(toTicks(wanted)) })}</p>
          <Button variant="secondary-cta" className="h-11 w-full" onClick={() => onListen(start + toTicks(wanted) - FADE_OUT)}>
            <Play className="fill-current" />
            {t('Listen to the end')}
          </Button>
        </>
      )}
      <Button variant="primary-cta" className="h-11 w-full" disabled={!plan && !isFaded} onClick={onDone}>
        {t('Keep it')}
      </Button>
    </EditorDialog>
  );
};

export default ShortenDialog;
