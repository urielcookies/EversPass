import type { DownloadType } from './download';

/** Enough for the details at the start of the file, without reading a whole RAW photo. */
const HEAD_BYTES = 512 * 1024;
const MAX_VALUE_BYTES = 256;
const INNER_FOLDER = 0x8769;
const TAKEN = 0x9003;
const ORIENTATION = 0x0112;
const TEXT = 2;
const SHORT = 3;
const LONG = 4;
const TYPE_SIZES: Record<number, number> = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1, 9: 4, 10: 8 };
/** Fujifilm RAW files hold a JPEG with the details, and say here where it starts. */
const FUJI_NAME = 'FUJIFILMCCD-RAW';
const FUJI_JPEG_POSITION = 84;

// Only these are copied. Location, serial numbers, names and small pictures of the photo before
// it was edited are left out by not being listed.
const PHOTO_TAGS: ReadonlySet<number> = new Set([
  0x010f, // Camera brand
  0x0110, // Camera model
  0x0132, // Date changed
]);
const CAMERA_TAGS: ReadonlySet<number> = new Set([
  0x829a, // Shutter speed
  0x829d, // Aperture
  0x8822, // Exposure program
  0x8827, // ISO
  TAKEN,
  0x9004, // Date saved
  0x9010, // Time zones of the three dates
  0x9011,
  0x9012,
  0x9204, // Exposure compensation
  0x9207, // Metering
  0x9209, // Flash
  0x920a, // Focal length
  0xa405, // Focal length on full frame
  0xa433, // Lens brand
  0xa434, // Lens model
]);

interface Entry {
  id: number;
  type: number;
  count: number;
  bytes: Uint8Array;
}

interface Details {
  isLittle: boolean;
  photo: Entry[];
  camera: Entry[];
}

const readName = (view: DataView, length: number): string =>
  new TextDecoder().decode(new Uint8Array(view.buffer, 0, Math.min(length, view.byteLength)));

const findStart = (view: DataView): number | null => {
  const start = readName(view, FUJI_NAME.length) === FUJI_NAME ? view.getUint32(FUJI_JPEG_POSITION) : 0;
  if (view.getUint16(start) !== 0xffd8) {
    return start;
  }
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

const readFolder = (view: DataView, start: number, folder: number, isLittle: boolean): Entry[] => {
  const entries: Entry[] = [];
  const count = view.getUint16(start + folder, isLittle);
  for (let index = 0; index < count; index += 1) {
    const position = start + folder + 2 + index * 12;
    if (position + 12 > view.byteLength) {
      break;
    }
    const type = view.getUint16(position + 2, isLittle);
    const length = view.getUint32(position + 4, isLittle);
    const size = (TYPE_SIZES[type] ?? 0) * length;
    const offset = size <= 4 ? position + 8 : start + view.getUint32(position + 8, isLittle);
    if (size > 0 && size <= MAX_VALUE_BYTES && offset + size <= view.byteLength) {
      entries.push({
        id: view.getUint16(position, isLittle),
        type,
        count: length,
        bytes: new Uint8Array(view.buffer, offset, size).slice(),
      });
    }
  }
  return entries;
};

const readDetails = async (file: Blob): Promise<Details | null> => {
  try {
    const view = new DataView(await file.slice(0, HEAD_BYTES).arrayBuffer());
    const start = findStart(view);
    if (start === null || ![0x4949, 0x4d4d].includes(view.getUint16(start))) {
      return null;
    }
    const isLittle = view.getUint16(start) === 0x4949;
    const photo = readFolder(view, start, view.getUint32(start + 4, isLittle), isLittle);
    const inner = photo.find(({ id }) => id === INNER_FOLDER);
    const camera = inner
      ? readFolder(view, start, new DataView(inner.bytes.buffer).getUint32(0, isLittle), isLittle)
      : [];
    return {
      isLittle,
      photo: photo.filter(({ id }) => PHOTO_TAGS.has(id)),
      camera: camera.filter(({ id }) => CAMERA_TAGS.has(id)),
    };
  } catch {
    // A photo without readable details can still be downloaded.
    return null;
  }
};

const writeDate = (time: number): Uint8Array => {
  const date = new Date(time);
  const two = (value: number) => String(value).padStart(2, '0');
  const day = [date.getFullYear(), two(date.getMonth() + 1), two(date.getDate())].join(':');
  const hour = [two(date.getHours()), two(date.getMinutes()), two(date.getSeconds())].join(':');
  return new TextEncoder().encode(`${day} ${hour}\0`);
};

const makeNumber = (id: number, type: typeof SHORT | typeof LONG, value: number, isLittle: boolean): Entry => {
  const bytes = new Uint8Array(type === SHORT ? 2 : 4);
  const view = new DataView(bytes.buffer);
  if (type === SHORT) {
    view.setUint16(0, value, isLittle);
  } else {
    view.setUint32(0, value, isLittle);
  }
  return { id, type, count: 1, bytes };
};

/** Longer values go right after the folder, on even positions as the format asks. */
const packFolder = (entries: Entry[], position: number, isLittle: boolean): Uint8Array => {
  const sorted = [...entries].sort((a, b) => a.id - b.id);
  const folderSize = 2 + sorted.length * 12 + 4;
  const extra = sorted.reduce((total, { bytes }) => total + (bytes.length > 4 ? bytes.length + (bytes.length % 2) : 0), 0);
  const packed = new Uint8Array(folderSize + extra);
  const view = new DataView(packed.buffer);
  view.setUint16(0, sorted.length, isLittle);
  let end = folderSize;
  sorted.forEach(({ id, type, count, bytes }, index) => {
    const entry = 2 + index * 12;
    view.setUint16(entry, id, isLittle);
    view.setUint16(entry + 2, type, isLittle);
    view.setUint32(entry + 4, count, isLittle);
    if (bytes.length <= 4) {
      packed.set(bytes, entry + 8);
    } else {
      view.setUint32(entry + 8, position + end, isLittle);
      packed.set(bytes, end);
      end += bytes.length + (bytes.length % 2);
    }
  });
  return packed;
};

const packDetails = ({ isLittle, photo, camera }: Details): Uint8Array<ArrayBuffer> => {
  const headerSize = 8;
  // The photo has already been turned the right way up.
  const upright = makeNumber(ORIENTATION, SHORT, 1, isLittle);
  const describe = (position: number) =>
    packFolder([...photo, upright, makeNumber(INNER_FOLDER, LONG, position, isLittle)], headerSize, isLittle);
  const innerPosition = headerSize + describe(0).length;
  const first = describe(innerPosition);
  const inner = packFolder(camera, innerPosition, isLittle);

  const packed = new Uint8Array(innerPosition + inner.length);
  const view = new DataView(packed.buffer);
  view.setUint16(0, isLittle ? 0x4949 : 0x4d4d);
  view.setUint16(2, 42, isLittle);
  view.setUint32(4, headerSize, isLittle);
  packed.set(first, headerSize);
  packed.set(inner, innerPosition);
  return packed;
};

const getChecksum = (bytes: Uint8Array): number => {
  let value = 0xffffffff;
  bytes.forEach((byte) => {
    value ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      value = value & 1 ? (value >>> 1) ^ 0xedb88320 : value >>> 1;
    }
  });
  return (value ^ 0xffffffff) >>> 0;
};

const insert = (picture: Blob, position: number, block: Uint8Array<ArrayBuffer>): Blob =>
  new Blob([picture.slice(0, position), block, picture.slice(position)], { type: picture.type });

const addToJpeg = async (picture: Blob, details: Uint8Array): Promise<Blob> => {
  const head = new DataView(await picture.slice(0, 6).arrayBuffer());
  // Goes after the small header browsers start a JPEG with.
  const position = head.getUint16(2) === 0xffe0 ? 4 + head.getUint16(4) : 2;
  const block = new Uint8Array(10 + details.length);
  const view = new DataView(block.buffer);
  view.setUint16(0, 0xffe1);
  view.setUint16(2, 8 + details.length);
  view.setUint32(4, 0x45786966);
  block.set(details, 10);
  return insert(picture, position, block);
};

const addToPng = (picture: Blob, details: Uint8Array): Blob => {
  const afterSize = 33;
  const block = new Uint8Array(12 + details.length);
  const view = new DataView(block.buffer);
  view.setUint32(0, details.length);
  block.set(new TextEncoder().encode('eXIf'), 4);
  block.set(details, 8);
  view.setUint32(8 + details.length, getChecksum(block.subarray(4, 8 + details.length)));
  return insert(picture, afterSize, block);
};

/** Gives an edited photo the date and camera of the original, and never the place it was taken. */
export const copyDetails = async (
  original: Blob,
  edited: Blob,
  type: DownloadType,
  /** Used for photos that say when they were taken some other way. */
  takenAt?: number | null,
): Promise<Blob> => {
  const found = (await readDetails(original)) ?? { isLittle: true, photo: [], camera: [] };
  if (takenAt && !found.camera.some(({ id }) => id === TAKEN)) {
    const bytes = writeDate(takenAt);
    found.camera.push({ id: TAKEN, type: TEXT, count: bytes.length, bytes });
  }
  if (found.photo.length === 0 && found.camera.length === 0) {
    return edited;
  }
  const details = packDetails(found);
  return type === 'png' ? addToPng(edited, details) : addToJpeg(edited, details);
};
