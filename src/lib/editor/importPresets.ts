import { isEqual } from 'lodash-es';
import { readCube } from '@/lib/videoEditor/cube';
import { readLightroom } from './lightroom';
import type { SavedPreset } from './storage';
import { DEFAULT_ADJUSTMENTS } from './types';

interface ImportResult {
  added: (SavedPreset & { leftOut: string[] })[];
  /** Files that are neither a LUT nor a Lightroom preset. */
  failed: string[];
}

const isSame = (first: SavedPreset, second: SavedPreset): boolean => {
  if (first.label !== second.label || !first.table || !second.table) {
    return first.label === second.label && !first.table && !second.table && isEqual(first.adjustments, second.adjustments);
  }
  const { values } = second.table;
  return first.table.size === second.table.size && first.table.values.every((value, index) => value === values[index]);
};

/** Reads .cube and .xmp files. One that is here already isn't added again. */
export const readPresets = async (files: readonly File[], saved: readonly SavedPreset[], createId: () => string): Promise<ImportResult> => {
  const added: ImportResult['added'] = [];
  const failed: string[] = [];
  for (const file of files) {
    const label = file.name.replace(/\.(cube|xmp)$/i, '');
    const text = await file.text().catch(() => '');
    const id = createId();
    const shared = { id, createdAt: Date.now() + added.length };
    const table = readCube(text);
    const lightroom = table ? null : readLightroom(text);
    if (table) {
      added.push({ ...shared, label, table, adjustments: { ...DEFAULT_ADJUSTMENTS, lut: id, lutStrength: 100 }, leftOut: [] });
    } else if (lightroom) {
      added.push({ ...shared, label: lightroom.name ?? label, adjustments: lightroom.adjustments, leftOut: lightroom.leftOut });
    } else {
      failed.push(file.name);
    }
  }
  return { added: added.map((preset) => ({ ...preset, ...saved.find((item) => isSame(item, preset)) })), failed };
};
