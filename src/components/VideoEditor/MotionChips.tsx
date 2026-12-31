import { usePageText } from '@/i18n/usePageText';
import { EFFECTS, USUAL_STRENGTH } from '@/lib/videoEditor/effects';
import { getVideoClips, updateClip } from '@/lib/videoEditor/timeline';
import { TRANSITIONS, USUAL_TRANSITION } from '@/lib/videoEditor/transitions';
import { toTicks, type Clip, type EffectId, type Timeline, type TransitionId } from '@/lib/videoEditor/types';
import { Chips } from './controls';

/** A picture has to be a little larger to have room for a move. */
export const PAN_ZOOM = 1.15;

interface MotionChipsProps {
  clip: Clip;
  onChange: (changes: Partial<Clip>) => void;
  isRow?: boolean;
}

export const TransitionChips = ({ clip, onChange, isRow }: MotionChipsProps) => {
  const { t } = usePageText();
  return (
    <Chips<TransitionId | 'none'>
      isRow={isRow}
      label={t('Transition from the clip before')}
      items={[{ value: 'none', name: t('Hard cut') }, ...TRANSITIONS.map(({ id, name }) => ({ value: id, name: t(name) }))]}
      value={clip.dissolve ? (clip.transition ?? 'blend') : 'none'}
      onChange={(id) => onChange(id === 'none' ? { dissolve: undefined, transition: undefined } : { dissolve: clip.dissolve ?? toTicks(USUAL_TRANSITION), transition: id === 'blend' ? undefined : id })}
    />
  );
};

export const EffectChips = ({ clip, onChange, isRow }: MotionChipsProps) => {
  const { t } = usePageText();
  return (
    <Chips<EffectId | 'none'>
      isRow={isRow}
      label={t('Effect')}
      items={[{ value: 'none', name: t('None') }, ...EFFECTS.map(({ id, name }) => ({ value: id, name: t(name) }))]}
      value={clip.effect?.id ?? 'none'}
      onChange={(id) => onChange({ effect: id === 'none' ? undefined : { id, strength: clip.effect?.strength ?? USUAL_STRENGTH } })}
    />
  );
};

/** Gives every cut the transition of this one. */
export const setEveryTransition = (timeline: Timeline, { dissolve, transition }: Clip): Timeline =>
  getVideoClips(timeline)
    .slice(1)
    .reduce((result, { id }) => updateClip(result, id, { dissolve, transition }), timeline);
