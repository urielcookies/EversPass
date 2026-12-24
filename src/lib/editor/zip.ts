const LOCAL_HEADER = 0x04034b50;
const CENTRAL_HEADER = 0x02014b50;
const END_RECORD = 0x06054b50;
const VERSION = 20;
const UTF8_NAMES = 0x0800;

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, index) => {
  let value = index;
  for (let bit = 0; bit < 8; bit += 1) {
    value = value & 1 ? (value >>> 1) ^ 0xedb88320 : value >>> 1;
  }
  return value;
});

const getChecksum = (bytes: Uint8Array): number => {
  let value = 0xffffffff;
  for (let index = 0; index < bytes.length; index += 1) {
    value = CRC_TABLE[(value ^ bytes[index]) & 0xff] ^ (value >>> 8);
  }
  return (value ^ 0xffffffff) >>> 0;
};

const getTimestamp = (date: Date): number =>
  (((date.getFullYear() - 1980) << 25) |
    ((date.getMonth() + 1) << 21) |
    (date.getDate() << 16) |
    (date.getHours() << 11) |
    (date.getMinutes() << 5) |
    (date.getSeconds() >> 1)) >>>
  0;

/** Each field is a value and its size in bytes. */
const pack = (fields: [value: number, size: 2 | 4][]): Uint8Array<ArrayBuffer> => {
  const bytes = new Uint8Array(fields.reduce((total, [, size]) => total + size, 0));
  const view = new DataView(bytes.buffer);
  let offset = 0;
  fields.forEach(([value, size]) => {
    if (size === 2) {
      view.setUint16(offset, value, true);
    } else {
      view.setUint32(offset, value, true);
    }
    offset += size;
  });
  return bytes;
};

export interface Zip {
  readonly count: number;
  readonly size: number;
  add: (name: string, file: Blob) => Promise<void>;
  finish: () => Blob;
}

/** Stores files without compressing them, since JPEGs don't get any smaller. */
export const createZip = (): Zip => {
  const parts: BlobPart[] = [];
  const directory: BlobPart[] = [];
  let directorySize = 0;
  let offset = 0;
  let count = 0;

  return {
    get count() {
      return count;
    },
    get size() {
      return offset;
    },
    add: async (name, file) => {
      const checksum = getChecksum(new Uint8Array(await file.arrayBuffer()));
      const encodedName = new TextEncoder().encode(name);
      const shared: [number, 2 | 4][] = [
        [VERSION, 2],
        [UTF8_NAMES, 2],
        [0, 2],
        [getTimestamp(new Date()), 4],
        [checksum, 4],
        [file.size, 4],
        [file.size, 4],
        [encodedName.length, 2],
        [0, 2],
      ];
      const local = pack([[LOCAL_HEADER, 4], ...shared]);
      const central = pack([
        [CENTRAL_HEADER, 4],
        [VERSION, 2],
        ...shared,
        [0, 2],
        [0, 2],
        [0, 2],
        [0, 4],
        [offset, 4],
      ]);
      parts.push(local, encodedName, file);
      directory.push(central, encodedName);
      directorySize += central.length + encodedName.length;
      offset += local.length + encodedName.length + file.size;
      count += 1;
    },
    finish: () =>
      new Blob(
        [
          ...parts,
          ...directory,
          pack([
            [END_RECORD, 4],
            [0, 2],
            [0, 2],
            [count, 2],
            [count, 2],
            [directorySize, 4],
            [offset, 4],
            [0, 2],
          ]),
        ],
        { type: 'application/zip' },
      ),
  };
};
