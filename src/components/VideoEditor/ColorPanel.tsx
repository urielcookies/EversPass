import type { ReactNode } from 'react';
import { atom } from 'nanostores';
import { useStore } from '@nanostores/react';
import { ClipboardPaste, Copy, Equal, FileUp, Wand2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { usePageText } from '@/i18n/usePageText';
import { cleanGrade } from '@/lib/videoEditor/grade';
import { GRADES, withoutKeys } from '@/lib/videoEditor/keyPoints';
import { getCamera } from '@/lib/videoEditor/looks';
import type { Clip, Grade, KeyName, Look, Media, Timeline, Wheel } from '@/lib/videoEditor/types';
import ColorWheel from './ColorWheel';
import { Chips, Section, Slider, toPercent } from './controls';
import CurveEditor from './CurveEditor';
import Scope from './Scope';
import type { ValuePart } from './Inspector';
import type { ColorTools } from './useColorTools';

/** Someone's color work, to use on another clip. */
const $copied = atom<Pick<Clip, 'camera' | 'look' | 'grade'> | null>(null);

interface ColorPanelProps {
  timeline: Timeline;
  clip: Clip;
  media: Media;
  tools: ColorTools;
  onChange: (change: Partial<Clip>, group: string) => void;
  onChangeAll: (change: Partial<Clip>) => void;
  /** The button that remembers a value at the red line. */
  getKeyButton: (label: string, name: KeyName) => ReactNode;
  onDone: () => void;
  getCanvas: () => HTMLCanvasElement | null;
  shows: (part: ValuePart) => boolean;
}

const toSigned = (value: number): string => `${value > 0 ? '+' : ''}${Math.round(value * 100)}`;
const toSteps = (value: number): string => `${value > 0 ? '+' : ''}${value.toFixed(2)}`;

const SLIDERS = [
  { name: 'exposure', label: 'Exposure', reach: 3, step: 0.05, format: toSteps },
  { name: 'contrast', label: 'Contrast', reach: 1, step: 0.01, format: toSigned },
  { name: 'highlights', label: 'Highlights', reach: 1, step: 0.01, format: toSigned },
  { name: 'shadows', label: 'Shadows', reach: 1, step: 0.01, format: toSigned },
  { name: 'warmth', label: 'Warmth', reach: 1, step: 0.01, format: toSigned },
  { name: 'tint', label: 'Tint', reach: 1, step: 0.01, format: toSigned },
  { name: 'saturation', label: 'Saturation', reach: 1, step: 0.01, format: toSigned },
] as const;

/** All the color work on one clip, in the order it happens. */
const ColorPanel = ({ timeline, clip, media, tools, onChange, onChangeAll, getKeyButton, onDone, getCanvas, shows }: ColorPanelProps) => {
  const { t } = usePageText();
  const copied = useStore($copied);
  const grade = clip.grade ?? {};
  const setGrade = (change: Partial<Grade>) => onChange({ grade: cleanGrade({ ...grade, ...change }) }, 'grade');
  const wheel = (name: 'dark' | 'middle' | 'bright', label: string) => (
    <ColorWheel label={t(label)} value={grade[name]} onChange={(value: Wheel | undefined) => setGrade({ [name]: value })} onDone={onDone} />
  );
  const strength = (look: Look, save: (look: Look) => void) => (
    <Slider label={t('Strength')} value={look.strength} min={0} max={1} step={0.01} usual={1} format={toPercent} onChange={(value) => save({ ...look, strength: value })} onDone={onDone} />
  );
  const camera = getCamera(timeline, clip, media.log);
  const saveCamera = (next: Look) => onChange({ camera: next }, 'camera');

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
                <Button variant="secondary-cta" className="h-10 min-w-0 px-2" onClick={() => $copied.set({ camera: clip.camera, look: clip.look, grade: clip.grade })}>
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
      {shows('camera') && (
        <Section part="camera" title={t('Camera')}>
          <Chips<string> label={t('Camera')} items={tools.getCameraItems(camera)} value={camera?.id ?? ''} onChange={(id) => saveCamera({ id, strength: id ? 1 : 0 })} />
          {camera?.id && strength(camera, saveCamera)}
          <button type="button" onClick={() => tools.pickLut((id) => saveCamera({ id, strength: 1 }))} className="flex h-9 items-center gap-1.5 text-sm font-semibold text-sky-700 dark:text-sky-300">
            <FileUp className="h-4 w-4" aria-hidden />
            {t('Add a LUT')}
          </button>
        </Section>
      )}
      {shows('light') && (
        <Section part="light" title={t('Light and color')}>
          {SLIDERS.map(({ name, label, reach, step, format }) => (
            <Slider key={name} label={t(label)} value={grade[name] ?? 0} min={-reach} max={reach} step={step} usual={0} format={format} onChange={(value) => setGrade({ [name]: value })} onDone={onDone} extra={getKeyButton(label, name)} />
          ))}
        </Section>
      )}
      {(shows('grain') || (shows('light') && !shows('graph'))) && (
        <Section part="grain" title={t('Less grain')}>
          <Slider label={t('Strength')} value={grade.clean ?? 0} min={0} max={1} step={0.01} usual={0} format={toPercent} onChange={(clean) => setGrade({ clean })} onDone={onDone} />
        </Section>
      )}
      {shows('wheels') && (
        <Section part="wheels" title={t('Color wheels')}>
          <div className="grid grid-cols-3 gap-2">
            {wheel('dark', 'Shadows')}
            {wheel('middle', 'Midtones')}
            {wheel('bright', 'Highlights')}
          </div>
        </Section>
      )}
      {shows('curves') && (
        <Section part="curves" title={t('Curves')}>
          <CurveEditor curves={grade.curves} onChange={(curves) => setGrade({ curves })} onDone={onDone} />
        </Section>
      )}
      {clip.grade && (shows('light') || shows('wheels') || shows('curves')) && (
        <div className="px-4 pt-4 [[data-tool-values]_&]:px-0">
          <Button
            variant="secondary-cta"
            className="h-10 w-full"
            onClick={() => {
              onChange({ grade: undefined, keys: withoutKeys(clip, GRADES) }, 'grade-reset');
              onDone();
            }}
          >
            {t('Take away all color work')}
          </Button>
        </div>
      )}
    </>
  );
};

export default ColorPanel;
