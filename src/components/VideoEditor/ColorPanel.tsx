import type { ReactNode } from 'react';
import { atom } from 'nanostores';
import { useStore } from '@nanostores/react';
import { ClipboardPaste, Copy, Equal, Wand2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { usePageText } from '@/i18n/usePageText';
import { cleanGrade } from '@/lib/videoEditor/grade';
import { withoutKeys } from '@/lib/videoEditor/keyPoints';
import type { Clip, Grade, KeyName, Media, Timeline } from '@/lib/videoEditor/types';
import ColorSteps from './ColorSteps';
import { Section, Slider, toPercent } from './controls';
import Scope from './Scope';
import type { ValuePart } from './Inspector';
import type { ColorTools } from './useColorTools';
import type { ChangeTimeline } from './useTimelineHistory';

/** Someone's color work, to use on another clip. */
const $copied = atom<Pick<Clip, 'camera' | 'look' | 'grade' | 'steps'> | null>(null);

interface ColorPanelProps {
  timeline: Timeline;
  clip: Clip;
  media: Media;
  tools: ColorTools;
  onChange: (change: Partial<Clip>, group: string) => void;
  onChangeTimeline: ChangeTimeline;
  getTime: () => number;
  onChangeAll: (change: Partial<Clip>) => void;
  /** The button that remembers a value at the red line. */
  getKeyButton: (label: string, name: KeyName) => ReactNode;
  onDone: () => void;
  getCanvas: () => HTMLCanvasElement | null;
  shows: (part: ValuePart) => boolean;
}

/** All the color work on one clip, in the order it happens. */
const ColorPanel = ({ timeline, clip, media, tools, onChange, onChangeTimeline, getTime, onChangeAll, getKeyButton, onDone, getCanvas, shows }: ColorPanelProps) => {
  const { t } = usePageText();
  const copied = useStore($copied);
  const grade = clip.grade ?? {};
  const setGrade = (change: Partial<Grade>) => onChange({ grade: cleanGrade({ ...grade, ...change }) }, 'grade');

  return (
    <>
      {(shows('graph') || shows('copy')) && (
        <Section part="graph" title={t('Color')}>
          {shows('graph') && <Scope getCanvas={getCanvas} />}
          {shows('copy') && (
            <>
              {tools.openEvenOut && (
                <Button variant="secondary-cta" className="h-10 w-full" disabled={tools.isWorking} onClick={tools.openEvenOut}>
                  <Equal />
                  {t('Even out clips')}
                </Button>
              )}
              <div className="grid grid-cols-2 gap-2">
                <Button variant="secondary-cta" className="h-10 min-w-0 px-2" disabled={tools.isWorking} onClick={() => void tools.fix([clip])}>
                  <Wand2 />
                  {t('Fix light')}
                </Button>
                <Button variant="secondary-cta" className="h-10 min-w-0 px-2" onClick={() => $copied.set({ camera: clip.camera, look: clip.look, grade: clip.grade, steps: clip.steps?.filter(({ only }) => !only) })}>
                  <Copy />
                  {t('Copy color')}
                </Button>
                <Button variant="secondary-cta" className="h-10 min-w-0 px-2" disabled={!copied} onClick={() => copied && onChange({ ...copied, keys: withoutKeys(clip) }, 'paste')}>
                  <ClipboardPaste />
                  {t('Paste color')}
                </Button>
                <Button variant="secondary-cta" className="h-10 min-w-0 px-2" disabled={!copied} onClick={() => copied && onChangeAll(copied)}>
                  {t('Paste on all')}
                </Button>
              </div>
            </>
          )}
        </Section>
      )}
      {shows('grain') && (
        <Section part="grain" title={t('Less grain')}>
          <Slider label={t('Strength')} value={grade.clean ?? 0} min={0} max={1} step={0.01} usual={0} format={toPercent} onChange={(clean) => setGrade({ clean })} onDone={onDone} />
        </Section>
      )}
      {shows('steps') && <ColorSteps timeline={timeline} clip={clip} media={media} tools={tools} onChange={onChangeTimeline} onDone={onDone} getTime={getTime} getKeyButton={getKeyButton} />}
    </>
  );
};

export default ColorPanel;
