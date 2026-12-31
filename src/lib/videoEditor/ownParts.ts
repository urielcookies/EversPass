import { TEMPORARY_FOLDER } from './pickedFiles';
import { createId } from './timeline';

/** Safari keeps the whole file when a site saves only a part of it, so every clip would be the complete project. */
const keepsWholeFile = navigator.vendor.startsWith('Apple');
/** Until the page loads again, Safari also reads what was saved from where it came from, and that is gone by then. */
export const needsReload = keepsWholeFile;
const inMemory = new WeakSet<Blob>();
/** Smaller parts fit in memory, also when a phone has little of it. */
const FITS_IN_MEMORY = 2 ** 24;

const rebuild = (content: BlobPart, like: Blob): Blob =>
  like instanceof File ? new File([content], like.name, { type: like.type, lastModified: like.lastModified }) : new Blob([content], { type: like.type });

/** Gives a part of a file to the work as something that can be saved by itself. */
export const withOwnPart = async (part: Blob, signal: AbortSignal, work: (own: Blob) => Promise<void>): Promise<void> => {
  if (!keepsWholeFile) {
    return work(part);
  }
  if (part.size <= FITS_IN_MEMORY) {
    return work(rebuild(await part.arrayBuffer(), part));
  }
  const root = await navigator.storage.getDirectory();
  const folder = await root.getDirectoryHandle(TEMPORARY_FOLDER, { create: true });
  const name = createId();
  try {
    const handle = await folder.getFileHandle(name, { create: true });
    if (!('createWritable' in handle)) {
      // Older Safari has no other way
      return await work(rebuild(await part.arrayBuffer(), part));
    }
    await part.stream().pipeTo(await handle.createWritable(), { signal });
    await work(rebuild(await handle.getFile(), part));
  } finally {
    await folder.removeEntry(name).catch(() => undefined);
  }
};

const done = new WeakSet<Blob>();

/** Saving something again removes the file it was read from, and Safari still needs that one. So it's read into memory first. */
export const holdParts = async <T extends object>(item: T): Promise<T> => {
  if (!keepsWholeFile) {
    return item;
  }
  const held = await Promise.all(
    Object.entries(item).map(async ([key, value]) => {
      if (!(value instanceof Blob) || inMemory.has(value)) {
        return [key, value];
      }
      const content = await value.arrayBuffer().catch(() => null);
      const own = content ? rebuild(content, value) : value;
      inMemory.add(own);
      return [key, own];
    }),
  );
  return Object.fromEntries(held);
};

/** The same for everything that belongs to one clip, one after another. */
export const withOwnParts = async <T extends object>(item: T, signal: AbortSignal, work: (own: T) => Promise<void>): Promise<void> => {
  const found = Object.entries(item).find(([, value]) => value instanceof Blob && !done.has(value));
  if (!found) {
    return work(item);
  }
  const [key, part] = found;
  await withOwnPart(part, signal, (own) => {
    done.add(own);
    return withOwnParts({ ...item, [key]: own }, signal, work);
  });
};
