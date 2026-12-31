import EditorDialog from '@/components/Editor/EditorDialog';
import { usePageText } from '@/i18n/usePageText';
import { EFFECTS, USUAL_STRENGTH } from '@/lib/videoEditor/effects';
import type { Effect, EffectId } from '@/lib/videoEditor/types';
import { Chips, Section, Slider, toPercent } from './controls';

/** Every effect, for a new one at the red line. */
export const EffectDialog = ({ onChoose, onClose }: { onChoose: (id: EffectId) => void; onClose: () => void }) => {
  const { t } = usePageText();
  return (
    <EditorDialog title={t('Add an effect')} description={t('It starts at the red line. Drag it on the timeline, or pull its ends to make it longer.')} onClose={onClose}>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {EFFECTS.map(({ id, name }) => (
          <button
            key={id}
            type="button"
            onClick={() => onChoose(id)}
            className="h-12 rounded-md border border-slate-200 bg-slate-50 px-3 text-sm font-semibold transition hover:border-slate-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sky-500 active:scale-95 dark:border-slate-700 dark:bg-slate-900 dark:hover:border-slate-500"
          >
            {t(name)}
          </button>
        ))}
      </div>
    </EditorDialog>
  );
};

interface EffectValuesProps {
  effect: Effect;
  onChoose: (id: EffectId) => void;
  onStrength: (strength: number) => void;
  onDone: () => void;
}

/** What can change about an effect with a place of its own on the timeline. */
export const EffectValues = ({ effect, onChoose, onStrength, onDone }: EffectValuesProps) => {
  const { t } = usePageText();
  return (
    <Section part="effect" title={t('Effect')}>
      <Chips<EffectId> label={t('Effect')} items={EFFECTS.map(({ id, name }) => ({ value: id, name: t(name) }))} value={effect.id} onChange={onChoose} />
      <Slider label={t('Strength')} value={effect.strength} min={0.05} max={1} step={0.01} usual={USUAL_STRENGTH} format={toPercent} onChange={onStrength} onDone={onDone} />
    </Section>
  );
};
