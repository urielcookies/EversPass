import { compact, omit } from 'lodash-es';
import { atom } from 'nanostores';
import type { Lut, LutTable } from './cube';
import { readCube } from './cube';
import { $savePlaces } from './savePlace';
import { deleteLut, listLuts, saveLut } from './storage';
import { createId } from './timeline';
import type { Look, Timeline } from './types';

/** Looks with this in front of their id are tables someone added. */
const PREFIX = 'lut:';
export const STANDARD = 'standard';

/** The tables someone added, of all their projects. */
export const $luts = atom<Lut[]>([]);

export const toLookId = ({ id }: Lut): string => `${PREFIX}${id}`;

export const findLut = (lookId: string): Lut | null => (lookId.startsWith(PREFIX) ? ($luts.get().find((lut) => toLookId(lut) === lookId) ?? null) : null);

let loading: Promise<void> | null = null;

export const loadLuts = (): Promise<void> => {
  loading ??= listLuts()
    .then((luts) => $luts.set(luts))
    .catch(() => {
      loading = null;
    });
  return loading;
};

/** Deleting a project can take tables along. */
export const reloadLuts = async (): Promise<void> => {
  if (loading) {
    loading = null;
    await loadLuts();
  }
};

export const isForProject = ({ projectIds }: { projectIds?: string[] }, projectId: string): boolean => !projectIds || projectIds.includes(projectId);

const updateLut = async (next: Lut): Promise<void> => {
  $luts.set($luts.get().map((lut) => (lut.id === next.id ? next : lut)));
  // It works until the page closes, even without room to keep it
  await saveLut(next).catch(() => undefined);
};

/** Every look a video uses, wherever that is kept. */
export const getLooks = ({ clips, look, camera, styledFrom = [], steps = [], cameraSteps = [] }: Timeline): Look[] =>
  compact([
    look,
    camera,
    ...[...clips, ...styledFrom].flatMap((clip) => [clip.look, clip.camera]),
    ...[steps, ...cameraSteps.map((item) => item.steps), ...clips.map((clip) => clip.steps ?? []), ...styledFrom.map((clip) => clip.steps ?? [])].flat().map((step) => step.look),
  ]);

/** Tables that came along with color from another project belong to this one too, so they stay when the other one is deleted. */
export const joinLuts = (looks: readonly Look[], projectId: string): void => {
  const strange = $luts.get().filter((lut) => !isForProject(lut, projectId));
  strange
    .filter((lut) => looks.some(({ id }) => id === toLookId(lut)))
    .forEach((lut) => void updateLut({ ...lut, projectIds: [...(lut.projectIds ?? []), projectId] }));
};

export const shareLut = async (id: string): Promise<void> => {
  const lut = $luts.get().find((item) => item.id === id);
  if (lut?.projectIds) {
    await updateLut(omit(lut, 'projectIds'));
  }
};

/** Adds a table to a project, unless the same one is already here. */
export const adoptLut = async (name: string, { size, values, from, to }: LutTable, projectId?: string): Promise<Lut> => {
  await loadLuts();
  const known = $luts.get().find((lut) => lut.name === name && lut.size === size && lut.values.every((value, index) => value === values[index]));
  if (known) {
    if (projectId && !isForProject(known, projectId)) {
      const joined = { ...known, projectIds: [...(known.projectIds ?? []), projectId] };
      await updateLut(joined);
      return joined;
    }
    return known;
  }
  const lut: Lut = { id: createId(), name, size, values, from, to, ...(projectId && { projectIds: [projectId] }) };
  $luts.set([...$luts.get(), lut]);
  await saveLut(lut).catch(() => undefined);
  return lut;
};

/** Adds .cube files, and says which ones couldn't be read. The same table twice stays one. */
export const addLuts = async (files: readonly File[], projectId: string, kind: 'cameraLuts' | 'lookLuts' = 'lookLuts'): Promise<{ added: Lut[]; failed: string[] }> => {
  await loadLuts();
  const isForAll = $savePlaces.get()[kind] === 'all';
  const added: Lut[] = [];
  const failed: string[] = [];
  for (const file of files) {
    const table = readCube(await file.text().catch(() => ''));
    if (!table) {
      failed.push(file.name);
      continue;
    }
    const lut = await adoptLut(file.name.replace(/\.cube$/i, ''), table, projectId);
    if (isForAll) {
      await shareLut(lut.id);
    }
    added.push(lut);
  }
  return { added, failed };
};

/** Takes a table away from a project, or from all of them when it is for all. */
export const removeLut = async (id: string, projectId: string): Promise<void> => {
  const lut = $luts.get().find((item) => item.id === id);
  const others = lut?.projectIds?.filter((item) => item !== projectId) ?? [];
  if (lut && others.length > 0) {
    await updateLut({ ...lut, projectIds: others });
    return;
  }
  $luts.set($luts.get().filter((item) => item.id !== id));
  await deleteLut(id).catch(() => undefined);
};
