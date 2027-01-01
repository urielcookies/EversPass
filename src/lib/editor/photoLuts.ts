import type { LutTable } from '@/lib/videoEditor/cube';

const tables = new Map<string, LutTable>();

/** The color tables that photos and presets can name. */
export const keepPhotoLut = (id: string, table: LutTable): void => {
  // The same table stays the same object, so the graphics chip doesn't get it again
  if (!tables.has(id)) {
    tables.set(id, table);
  }
};

export const findPhotoLut = (id: string | null | undefined): LutTable | null => (id ? (tables.get(id) ?? null) : null);
