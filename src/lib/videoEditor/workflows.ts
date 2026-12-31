import { omit } from 'lodash-es';
import { atom } from 'nanostores';
import { $luts, shareLut, toLookId } from './luts';
import { replaceMatches } from './oldSteps';
import type { ColorStep, ColorStepKind } from './types';

/** Color steps to start from, with or without their LUTs and values. */
export interface Workflow {
  id: string;
  name: string;
  steps: ColorStep[];
  /** The only project that has it. Without one, it is for all projects. */
  projectId?: string;
}

const start = (id: string, name: string, kinds: ColorStepKind[]): Workflow => ({ id, name, steps: kinds.map((kind) => ({ id: `${id}-${kind}`, kind })) });

export const READY_WORKFLOWS: Workflow[] = [
  start('light', 'Light first', ['adjust', 'camera', 'look']),
  start('simple', 'Simple start', ['adjust', 'look']),
];

const KEY = 'everspass-color-workflows';

const readSaved = (): Workflow[] => {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(saved) ? (saved as Workflow[]).map((workflow) => ({ ...workflow, steps: replaceMatches(workflow.steps) })) : [];
  } catch {
    return [];
  }
};

/** The colors someone saved. */
export const $workflows = atom<Workflow[]>(typeof localStorage === 'undefined' ? [] : readSaved());

export const saveWorkflows = (workflows: Workflow[]): void => {
  $workflows.set(workflows);
  try {
    localStorage.setItem(KEY, JSON.stringify(workflows));
  } catch {
    // Without storage they last until the page closes
  }
};

/** A LUT that only one project has would be missing in the others, so it goes along. */
export const shareWorkflow = (id: string): void => {
  const all = $workflows.get();
  const lookIds = all.find((workflow) => workflow.id === id)?.steps.map(({ look }) => look?.id) ?? [];
  $luts
    .get()
    .filter((lut) => lookIds.includes(toLookId(lut)))
    .forEach((lut) => void shareLut(lut.id));
  saveWorkflows(all.map((workflow) => (workflow.id === id ? omit(workflow, 'projectId') : workflow)));
};

export const removeWorkflow = (id: string): void => saveWorkflows($workflows.get().filter((workflow) => workflow.id !== id));

/** For a project that was deleted. */
export const forgetWorkflows = (projectId: string): void => {
  const all = $workflows.get();
  if (all.some((workflow) => workflow.projectId === projectId)) {
    saveWorkflows(all.filter((workflow) => workflow.projectId !== projectId));
  }
};
