import { atom } from 'nanostores';
import type { ColorStep, ColorStepKind } from './types';

/** An order of color steps to start from. */
export interface Workflow {
  id: string;
  name: string;
  steps: ColorStep[];
}

const start = (id: string, name: string, kinds: ColorStepKind[]): Workflow => ({ id, name, steps: kinds.map((kind) => ({ id: `${id}-${kind}`, kind })) });

export const READY_WORKFLOWS: Workflow[] = [
  start('match', 'Match cameras first', ['match', 'camera', 'look']),
  start('light', 'Light first', ['adjust', 'camera', 'look']),
  start('simple', 'Simple start', ['adjust', 'look']),
];

const KEY = 'everspass-color-workflows';

const readSaved = (): Workflow[] => {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(saved) ? saved : [];
  } catch {
    return [];
  }
};

/** The ones someone made. */
export const $workflows = atom<Workflow[]>(typeof localStorage === 'undefined' ? [] : readSaved());

export const saveWorkflows = (workflows: Workflow[]): void => {
  $workflows.set(workflows);
  try {
    localStorage.setItem(KEY, JSON.stringify(workflows));
  } catch {
    // Without storage they last until the page closes
  }
};
