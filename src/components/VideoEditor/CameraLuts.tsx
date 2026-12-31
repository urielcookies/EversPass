import { useEffect } from 'react';
import { useStore } from '@nanostores/react';
import { X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { usePageText } from '@/i18n/usePageText';
import { $cameraLuts, findCameraLut, setCameraLut } from '@/lib/videoEditor/cameraLuts';
import { $luts, loadLuts, shareLut, STANDARD, toLookId } from '@/lib/videoEditor/luts';
import type { Look, Media } from '@/lib/videoEditor/types';

interface AlwaysForCameraProps {
  media: Media | undefined;
  /** The base LUT it has right now. */
  look: Look | undefined;
}

/** Keeps a base LUT for every new clip from the same camera, whichever camera that is. */
export const AlwaysForCamera = ({ media, look }: AlwaysForCameraProps) => {
  const { t } = usePageText();
  const all = useStore($cameraLuts);
  const luts = useStore($luts);
  const lut = luts.find((item) => toLookId(item) === look?.id);
  if (!media?.camera || !look?.id || (!lut && look.id !== STANDARD)) {
    return null;
  }
  const isChecked = findCameraLut(all, media)?.look.id === look.id;
  const toggle = () => {
    setCameraLut(media, isChecked ? null : look);
    if (!isChecked && lut) {
      // The other projects need it too
      void shareLut(lut.id);
    }
  };
  return (
    <button type="button" role="switch" aria-checked={isChecked} onClick={toggle} className="group flex min-h-10 w-full items-center gap-3 rounded-md text-left text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500">
      <span className="min-w-0 flex-1 font-semibold leading-tight">{t('Always for {camera}', { camera: media.camera })}</span>
      <span aria-hidden className="flex h-6 w-10 shrink-0 rounded-full bg-slate-300 p-0.5 transition-colors group-aria-checked:bg-sky-600 dark:bg-slate-700 dark:group-aria-checked:bg-sky-600">
        <span className="h-5 w-5 rounded-full bg-white transition-transform group-aria-checked:translate-x-4" />
      </span>
    </button>
  );
};

/** Every camera that has a base LUT of its own. */
export const CameraLutRows = () => {
  const { t } = usePageText();
  const all = useStore($cameraLuts);
  const luts = useStore($luts);
  useEffect(() => void loadLuts(), []);
  const getName = ({ id }: Look) => (id === STANDARD ? t('Automatic') : luts.find((lut) => toLookId(lut) === id)?.name);
  const shown = all.filter(({ look }) => getName(look));
  return (
    <section aria-label={t('Base LUT for each camera')} className="mb-3 px-2">
      <h3 className="pb-1 text-xs font-semibold text-slate-600 dark:text-slate-400">{t('Base LUT for each camera')}</h3>
      {shown.length > 0 && (
        <ul>
          {shown.map(({ camera, isLog, look }) => (
            <li key={`${camera}|${isLog}`} className="flex min-h-11 items-center gap-2">
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-semibold leading-tight">{isLog ? `${camera} (${t('log')})` : camera}</span>
                <span className="block truncate text-[13px] leading-tight text-slate-600 dark:text-slate-400">{getName(look)}</span>
              </span>
              <Button variant="icon-ghost" size="icon" className="h-10 w-10 shrink-0" aria-label={t('Remove the LUT of {camera}', { camera })} onClick={() => setCameraLut({ camera, log: isLog ? 'slog3' : undefined }, null)}>
                <X />
              </Button>
            </li>
          ))}
        </ul>
      )}
      <p className="text-[13px] leading-tight text-slate-600 dark:text-slate-400">
        {t(shown.length > 0 ? 'New clips from these cameras get their LUT by themselves.' : 'New clips stay as you filmed them. Choose a base LUT for a clip and turn on "Always", and new clips from that camera get it too.')}
      </p>
    </section>
  );
};
