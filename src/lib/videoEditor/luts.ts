import { atom } from 'nanostores';
import type { Lut, LutTable } from './cube';
import { readCube } from './cube';
import { deleteLut, listLuts, saveLut } from './storage';
import { createId } from './timeline';

/** Looks with this in front of their id are tables someone added. */
const PREFIX = 'lut:';
export const STANDARD = 'standard';

/** The tables someone added, for all of their videos. */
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

/** Keeps a table that was made here. */
export const keepLut = async (name: string, table: LutTable): Promise<Lut> => {
  await loadLuts();
  const lut = { id: createId(), name, ...table };
  $luts.set([...$luts.get(), lut]);
  await saveLut(lut).catch(() => undefined);
  return lut;
};

/** Adds .cube files, and says which ones couldn't be read. The same table twice stays one. */
export const addLuts = async (files: readonly File[]): Promise<{ added: Lut[]; failed: string[] }> => {
  await loadLuts();
  const added: Lut[] = [];
  const failed: string[] = [];
  for (const file of files) {
    const table = readCube(await file.text().catch(() => ''));
    if (!table) {
      failed.push(file.name);
      continue;
    }
    const name = file.name.replace(/\.cube$/i, '');
    const known = $luts.get().find((lut) => lut.name === name && lut.size === table.size && lut.values.every((value, index) => value === table.values[index]));
    const lut = known ?? { id: createId(), name, ...table };
    if (!known) {
      $luts.set([...$luts.get(), lut]);
      // It works until the page closes, even without room to keep it
      await saveLut(lut).catch(() => undefined);
    }
    added.push(lut);
  }
  return { added, failed };
};

export const removeLut = async (id: string): Promise<void> => {
  $luts.set($luts.get().filter((lut) => lut.id !== id));
  await deleteLut(id).catch(() => undefined);
};
