import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { isEqual } from 'lodash-es';
import { Plus, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useFingerSlide } from '@/components/VideoEditor/controls';
import { usePageText } from '@/i18n/usePageText';
import { renderLooks } from '@/lib/editor/exportImage';
import { applyStrength, BASIC_PRESETS, FILM_PRESETS, findStrength, type Preset } from '@/lib/editor/presets';
import type { EditorImage } from '@/lib/editor/rawDecoder';
import { DEFAULT_ADJUSTMENTS, type Adjustments } from '@/lib/editor/types';
import { useGlide } from '@/lib/motion';
import { cn } from '@/lib/utils';

interface PresetStripProps {
  image: EditorImage;
  adjustments: Adjustments;
  savedPresets: Preset[];
  onSelect: (adjustments: Adjustments) => void;
  onStrengthChange: (adjustments: Adjustments) => void;
  onStepEnd: () => void;
  onSave: (name: string) => void;
  onRemove: (preset: Preset) => void;
}

const PresetStrip = ({
  image,
  adjustments,
  savedPresets,
  onSelect,
  onStrengthChange,
  onStepEnd,
  onSave,
  onRemove,
}: PresetStripProps) => {
  const { t } = usePageText('editor');
  const [previews, setPreviews] = useState<Record<string, string>>({});
  const [lastUsedId, setLastUsedId] = useState<string | null>(null);
  const [newName, setNewName] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  useGlide(listRef, savedPresets.map(({ id }) => id).join());

  const presets = useMemo(() => [...BASIC_PRESETS, ...FILM_PRESETS, ...savedPresets], [savedPresets]);
  const groups = [
    { title: 'Basics', items: BASIC_PRESETS },
    { title: 'Film recipes', items: FILM_PRESETS },
    { title: 'Your presets', items: savedPresets },
  ].filter(({ items }) => items.length > 0);

  useEffect(() => {
    let isCurrent = true;
    renderLooks(
      image,
      presets.map((preset) => preset.adjustments),
    )
      .then((urls) => {
        if (isCurrent) {
          setPreviews(Object.fromEntries(presets.map((preset, index) => [preset.id, urls[index]])));
        }
      })
      // Presets still work by name when their pictures can't be drawn.
      .catch(() => undefined);
    return () => {
      isCurrent = false;
    };
  }, [image, presets]);

  const isUnedited = isEqual(adjustments, DEFAULT_ADJUSTMENTS);
  const matches = presets.filter((preset) => findStrength(preset.adjustments, adjustments) !== null);
  const active = matches.find((preset) => preset.id === lastUsedId) ?? matches[0];

  // At strength 0 the photo is unedited, so remember the preset to let the slider come back up.
  const adjustable = isUnedited ? presets.find((preset) => preset.id === lastUsedId) : active;
  const strength =
    adjustable && !isUnedited ? (findStrength(adjustable.adjustments, adjustments) ?? 0) : 0;
  const canAdjust = adjustable !== undefined && !isEqual(adjustable.adjustments, DEFAULT_ADJUSTMENTS);

  const finger = useFingerSlide(strength, (event) => {
    if (adjustable) {
      setLastUsedId(adjustable.id);
      onStrengthChange(applyStrength(adjustable.adjustments, event.target.valueAsNumber));
    }
  });

  const handleSave = (event: FormEvent) => {
    event.preventDefault();
    const name = newName?.trim();
    if (name) {
      onSave(name);
      setNewName(null);
    }
  };

  const strengthSlider = canAdjust && (
    <label className="flex w-full items-center gap-2 text-xs text-slate-600 dark:text-slate-400">
      <span className="lg:hidden">{t('Strength')}</span>
      <input
        type="range"
        min={0}
        max={100}
        value={strength}
        aria-label={t('Preset strength')}
        {...finger}
        onPointerDown={(event) => {
          onStepEnd();
          finger.onPointerDown(event);
        }}
        onKeyDown={(event) => {
          if (!event.repeat) {
            onStepEnd();
          }
        }}
        className="h-6 min-w-0 flex-1 cursor-pointer touch-pan-y accent-sky-600 dark:[color-scheme:dark]"
      />
      <span className="w-8 text-right tabular-nums">{strength}%</span>
    </label>
  );

  return (
    <section className="flex flex-col px-4 lg:gap-4 lg:px-0" aria-label={t('Presets')}>
      <div className="flex h-9 items-center gap-3 lg:order-last">
        <div className="min-w-0 flex-1 lg:hidden">{strengthSlider}</div>
        {newName === null ? (
          <Button
            variant="ghost"
            className="shrink-0 px-2 lg:-ml-2"
            disabled={isUnedited}
            onClick={() => setNewName('')}
          >
            <Plus />
            {t('Save this look')}
          </Button>
        ) : (
          <form onSubmit={handleSave} className="flex shrink-0 items-center gap-1 lg:w-full">
            <input
              autoFocus
              value={newName}
              maxLength={30}
              placeholder={t('Preset name')}
              aria-label={t('Preset name')}
              onChange={(event) => setNewName(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Escape') {
                  setNewName(null);
                }
              }}
              className="h-9 w-32 min-w-0 rounded-md border border-slate-300 bg-transparent px-2 text-base text-slate-900 focus:outline-none focus:ring-1 focus:ring-sky-500 dark:border-slate-700 dark:text-white lg:flex-1 lg:text-sm"
            />
            <Button type="submit" variant="primary-cta" className="px-3" disabled={!newName.trim()}>
              {t('Save')}
            </Button>
            <Button variant="ghost" size="icon" aria-label={t('Cancel')} onClick={() => setNewName(null)}>
              <X />
            </Button>
          </form>
        )}
      </div>

      <div ref={listRef} className="relative flex gap-6 overflow-x-auto p-1 lg:flex-col lg:gap-7 lg:overflow-visible lg:p-0">
        {groups.map(({ title, items }) => (
          <div key={title} className="shrink-0">
            {/* Stays in view on phones while its presets scroll by. */}
            <h3 className="sticky left-1 mb-1 w-max text-xs font-semibold text-slate-900 dark:text-slate-50 lg:static lg:mb-2.5 lg:text-sm">
              {t(title)}
            </h3>
          <ul className="flex gap-2 lg:grid lg:grid-cols-2 lg:gap-x-3 lg:gap-y-4">
            {items.map((preset) => {
              const isActive = preset.id === active?.id;
              const isSaved = savedPresets.some(({ id }) => id === preset.id);
              return (
                <li key={preset.id} data-glide={preset.id} className="relative w-20 shrink-0 lg:w-auto">
                  <button
                    type="button"
                    aria-pressed={isActive}
                    title={preset.label}
                    onClick={() => {
                      setLastUsedId(preset.id);
                      onSelect(preset.adjustments);
                    }}
                    className="group block w-full text-left text-xs focus:outline-none lg:text-[13px]"
                  >
                    <span
                      className={cn(
                        'block aspect-[3/2] w-full overflow-hidden rounded-sm bg-slate-200 group-focus-visible:ring-2 group-focus-visible:ring-sky-500 dark:bg-slate-800',
                        isActive && 'ring-2 ring-slate-900 dark:ring-slate-50',
                      )}
                    >
                      {previews[preset.id] && (
                        <img src={previews[preset.id]} alt="" className="h-full w-full object-cover" />
                      )}
                    </span>
                    <span
                      className={cn(
                        'mt-1 block truncate lg:mt-1.5',
                        isActive
                          ? 'font-medium text-slate-900 dark:text-white'
                          : 'text-slate-600 dark:text-slate-400',
                      )}
                    >
                      {preset.label}
                    </span>
                  </button>
                  {preset.id === adjustable?.id && <div className="hidden lg:block">{strengthSlider}</div>}
                  {isSaved && (
                    <button
                      type="button"
                      onClick={() => onRemove(preset)}
                      aria-label={t('Delete preset {name}', { name: preset.label })}
                      title={t('Delete preset')}
                      className="absolute right-0.5 top-0.5 flex h-6 w-6 items-center justify-center rounded-full bg-black/70 text-white hover:bg-red-600"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
          </div>
        ))}
      </div>
    </section>
  );
};

export default PresetStrip;
