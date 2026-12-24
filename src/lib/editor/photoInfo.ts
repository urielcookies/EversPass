/** Enough for the details at the start of the file, without reading a whole RAW photo. */
const HEAD_BYTES = 512 * 1024;
const MAX_FOLDERS = 16;
const EXIF_FOLDER = 0x8769;
const TAKEN = 0x9003;
const CHANGED = 0x0132;
/** Fujifilm RAW files hold a JPEG with the details, and say here where it starts. */
const FUJI_NAME = 'FUJIFILMCCD-RAW';
const FUJI_JPEG_POSITION = 84;

/** "2026:12:24 18:30:05", in the time of wherever the camera was set to. */
const parseDate = (text: string): number | null => {
  const parts = /^(\d{4})\D(\d{2})\D(\d{2})\D(\d{2})\D(\d{2})\D(\d{2})/.exec(text)?.slice(1).map(Number);
  if (!parts || parts[0] < 1900) {
    return null;
  }
  const [year, month, day, hours, minutes, seconds] = parts;
  const time = new Date(year, month - 1, day, hours, minutes, seconds).getTime();
  return Number.isNaN(time) ? null : time;
};

const readText = (view: DataView, offset: number, length: number): string =>
  offset + length > view.byteLength
    ? ''
    : new TextDecoder().decode(new Uint8Array(view.buffer, view.byteOffset + offset, length));

const readDates = (view: DataView, start: number): number | null => {
  const isLittle = view.getUint16(start) === 0x4949;
  const waiting = [view.getUint32(start + 4, isLittle)];
  const visited = new Set<number>();
  let changed: number | null = null;

  while (waiting.length > 0 && visited.size < MAX_FOLDERS) {
    const folder = start + (waiting.shift() ?? 0);
    if (folder <= start || visited.has(folder) || folder + 2 > view.byteLength) {
      continue;
    }
    visited.add(folder);
    const count = view.getUint16(folder, isLittle);
    for (let index = 0; index < count; index += 1) {
      const entry = folder + 2 + index * 12;
      if (entry + 12 > view.byteLength) {
        break;
      }
      const id = view.getUint16(entry, isLittle);
      const value = view.getUint32(entry + 8, isLittle);
      if (id === EXIF_FOLDER) {
        waiting.push(value);
      } else if (id === TAKEN || id === CHANGED) {
        const date = parseDate(readText(view, start + value, 19));
        if (id === TAKEN && date !== null) {
          return date;
        }
        changed ??= date;
      }
    }
  }
  return changed;
};

const findJpegDetails = (view: DataView, start: number): number | null => {
  let position = start + 2;
  while (position + 10 < view.byteLength && view.getUint8(position) === 0xff) {
    // "Exif" followed by two empty bytes.
    if (view.getUint8(position + 1) === 0xe1 && view.getUint32(position + 4) === 0x45786966) {
      return position + 10;
    }
    position += 2 + view.getUint16(position + 2);
  }
  return null;
};

/** When a photo was taken, or null for photos that don't say. Only throws when the file can't be read. */
export const readTakenAt = async (file: Blob): Promise<number | null> => {
  const bytes = await file.slice(0, HEAD_BYTES).arrayBuffer();
  try {
    const view = new DataView(bytes);
    const isFuji = readText(view, 0, FUJI_NAME.length) === FUJI_NAME;
    const start = isFuji ? view.getUint32(FUJI_JPEG_POSITION) : 0;
    const details = view.getUint16(start) === 0xffd8 ? findJpegDetails(view, start) : start;
    if (details === null || ![0x4949, 0x4d4d].includes(view.getUint16(details))) {
      return null;
    }
    return readDates(view, details);
  } catch {
    return null;
  }
};
