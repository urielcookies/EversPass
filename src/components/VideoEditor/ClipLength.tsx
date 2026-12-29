import { useEffect, useRef } from 'react';
import { Pause, Play } from 'lucide-react';
import EditorDialog from '@/components/Editor/EditorDialog';
import { Button } from '@/components/ui/button';
import { usePageText } from '@/i18n/usePageText';
import { toSeconds, toTicks, type Clip, type Media } from '@/lib/videoEditor/types';
import { Chips, NumberField } from './controls';
import MomentPicker from './MomentPicker';

const USUAL_SECONDS = [1, 2, 3, 5, 10];
const SHORTEST = 0.1;
/** The picture in the window, in pixels. */
const PICTURE_WIDTH = 640;

interface ClipLengthProps {
  clip: Clip;
  media: Media;
  /** In seconds. */
  longest: number;
  isPlaying: boolean;
  /** Where the video shows. The window has a copy of it, because it covers the real one. */
  getCanvas: () => HTMLCanvasElement | null;
  subscribeTime: (onTime: (time: number) => void) => () => void;
  onLength: (duration: number) => void;
  /** Where in the file the clip begins now, in ticks. */
  onMoment: (offset: number) => void;
  onMomentDone: () => void;
  onPlay: () => void;
  onPause: () => void;
  onClose: () => void;
}

/** How long a clip is, and which part of its file shows then. */
const ClipLength = ({ clip, media, longest, isPlaying, getCanvas, subscribeTime, onLength, onMoment, onMomentDone, onPlay, onPause, onClose }: ClipLengthProps) => {
  const { t } = usePageText();
  const pictureRef = useRef<HTMLCanvasElement>(null);
  const end = clip.start + clip.duration;

  useEffect(() => {
    let frame = 0;
    const copy = () => {
      const [picture, source] = [pictureRef.current, getCanvas()];
      if (picture && source && source.width > 0) {
        const height = Math.round((PICTURE_WIDTH * source.height) / source.width);
        if (picture.height !== height) {
          picture.height = height;
        }
        picture.getContext('2d')?.drawImage(source, 0, 0, picture.width, picture.height);
      }
      frame = requestAnimationFrame(copy);
    };
    copy();
    return () => cancelAnimationFrame(frame);
  }, [getCanvas]);

  const pauseRef = useRef(onPause);
  pauseRef.current = onPause;
  useEffect(() => (isPlaying ? subscribeTime((time) => time >= end && pauseRef.current()) : undefined), [end, isPlaying, subscribeTime]);

  const close = () => {
    onPause();
    onClose();
  };
  return (
    <EditorDialog title={t('Length')} description={t('Choose how long the clip is, then drag the frame to the part you want.')} onClose={close}>
      <canvas ref={pictureRef} width={PICTURE_WIDTH} height={360} aria-hidden className="mx-auto block max-h-[34dvh] max-w-full rounded-md bg-black" />
      <MomentPicker clip={clip} media={media} onChange={onMoment} onDone={onMomentDone} />
      <Chips<number>
        label={t('How long it stays')}
        items={USUAL_SECONDS.filter((seconds) => seconds <= longest).map((value) => ({ value, name: t('{count} s', { count: value }) }))}
        value={toSeconds(clip.duration)}
        onChange={(seconds) => onLength(toTicks(seconds))}
      />
      <NumberField label={t('Exact length')} value={toSeconds(clip.duration)} min={SHORTEST} max={longest} unit={t('seconds')} onChange={(seconds) => onLength(toTicks(seconds))} />
      <div className="grid grid-cols-2 gap-2">
        <Button variant="secondary-cta" className="h-11" onClick={isPlaying ? onPause : onPlay}>
          {isPlaying ? <Pause /> : <Play />}
          {t(isPlaying ? 'Pause' : 'Play')}
        </Button>
        <Button variant="primary-cta" className="h-11" onClick={close}>
          {t('Done')}
        </Button>
      </div>
    </EditorDialog>
  );
};

export default ClipLength;
