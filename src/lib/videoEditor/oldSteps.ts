import type { ColorStep } from './types';

type OldStep = Omit<ColorStep, 'kind'> & { kind: ColorStep['kind'] | 'match' };

/** There were steps to match two cameras once. One with a LUT does the same as a look, and the others did nothing. */
export const replaceMatches = (steps: OldStep[]): ColorStep[] => steps.flatMap(({ kind, ...step }) => (kind !== 'match' ? [{ ...step, kind }] : step.look?.id ? [{ ...step, kind: 'look' as const }] : []));
