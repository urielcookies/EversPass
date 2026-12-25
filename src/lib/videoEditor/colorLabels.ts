import { BufferTarget, CanvasSource, Mp4OutputFormat, Output, type VideoEncodingConfig } from 'mediabunny';

/** What nearly every video uses, and what apps expect when they don't look. */
const COLOR_SPACE = { primaries: 'bt709', transfer: 'iec61966-2-1', matrix: 'bt709', fullRange: false } as const;
/** The same three, as H.264 numbers them. */
const COLOR_NUMBERS = [1, 13, 1];
const PROFILES_WITH_CHROMA = [100, 110, 122, 244, 44, 83, 86, 118, 128, 138, 139, 134, 135];
const ANY_ASPECT = 255;

/** Reads and changes single bits, which is how H.264 stores its settings. */
class Bits {
  place = 0;

  constructor(private readonly bytes: Uint8Array) {}

  read(count = 1): number {
    let value = 0;
    for (let index = 0; index < count; index += 1) {
      value = value * 2 + ((this.bytes[this.place >> 3] >> (7 - (this.place & 7))) & 1);
      this.place += 1;
    }
    return value;
  }

  write(value: number, count = 1): void {
    for (let index = count - 1; index >= 0; index -= 1) {
      const mask = 1 << (7 - (this.place & 7));
      const isOn = ((value >> index) & 1) === 1;
      this.bytes[this.place >> 3] = isOn ? this.bytes[this.place >> 3] | mask : this.bytes[this.place >> 3] & ~mask;
      this.place += 1;
    }
  }

  /** Numbers of any length, called Exp-Golomb. */
  readNumber(): number {
    let zeros = 0;
    while (this.read() === 0) {
      zeros += 1;
      if (zeros > 32) {
        throw new Error('These settings can not be read.');
      }
    }
    return 2 ** zeros - 1 + this.read(zeros);
  }

  readSigned(): number {
    const value = this.readNumber();
    return value % 2 === 1 ? (value + 1) / 2 : -value / 2;
  }
}

/** Two zeros in a row are followed by a three that isn't part of the settings. */
const removeMarkers = (bytes: Uint8Array): Uint8Array =>
  bytes.filter((byte, index) => !(byte === 3 && index > 1 && bytes[index - 1] === 0 && bytes[index - 2] === 0));

const addMarkers = (bytes: Uint8Array): Uint8Array => {
  const result: number[] = [];
  bytes.forEach((byte) => {
    if (byte <= 3 && result.length > 1 && result[result.length - 1] === 0 && result[result.length - 2] === 0) {
      result.push(3);
    }
    result.push(byte);
  });
  return new Uint8Array(result);
};

const skipScalingList = (bits: Bits, size: number): void => {
  let last = 8;
  let next = 8;
  for (let index = 0; index < size; index += 1) {
    if (next !== 0) {
      next = (last + bits.readSigned() + 256) % 256;
    }
    last = next === 0 ? last : next;
  }
};

/** Goes to where the colors are described, or returns false when they aren't. */
const findColors = (bits: Bits): boolean => {
  bits.read(8);
  const profile = bits.read(8);
  bits.read(16);
  bits.readNumber();
  if (PROFILES_WITH_CHROMA.includes(profile)) {
    const chroma = bits.readNumber();
    if (chroma === 3) {
      bits.read();
    }
    bits.readNumber();
    bits.readNumber();
    bits.read();
    if (bits.read()) {
      for (let index = 0; index < (chroma === 3 ? 12 : 8); index += 1) {
        if (bits.read()) {
          skipScalingList(bits, index < 6 ? 16 : 64);
        }
      }
    }
  }
  bits.readNumber();
  const order = bits.readNumber();
  if (order === 0) {
    bits.readNumber();
  } else if (order === 1) {
    bits.read();
    bits.readSigned();
    bits.readSigned();
    const count = bits.readNumber();
    for (let index = 0; index < count; index += 1) {
      bits.readSigned();
    }
  }
  bits.readNumber();
  bits.read();
  bits.readNumber();
  bits.readNumber();
  if (!bits.read()) {
    bits.read();
  }
  bits.read();
  if (bits.read()) {
    [1, 2, 3, 4].forEach(() => bits.readNumber());
  }
  if (!bits.read()) {
    return false;
  }
  if (bits.read() && bits.read(8) === ANY_ASPECT) {
    bits.read(32);
  }
  if (bits.read()) {
    bits.read();
  }
  return bits.read() === 1;
};

/** Changes how the colors are described inside an H.264 video, so every app reads them the same way. */
export const labelColors = (description: Uint8Array): Uint8Array => {
  const count = description[5] & 31;
  const length = (description[6] << 8) | description[7];
  if (description[0] !== 1 || count !== 1) {
    return description;
  }
  const settings = removeMarkers(description.slice(8, 8 + length));
  const bits = new Bits(settings);
  if (!findColors(bits)) {
    return description;
  }
  bits.read(3);
  bits.write(0);
  if (bits.read()) {
    COLOR_NUMBERS.forEach((number) => bits.write(number, 8));
  }
  const changed = addMarkers(settings);
  const result = new Uint8Array(description.length - length + changed.length);
  result.set(description.subarray(0, 6));
  result.set([changed.length >> 8, changed.length & 255], 6);
  result.set(changed, 8);
  result.set(description.subarray(8 + length), 8 + changed.length);
  return result;
};

const toBytes = (source: AllowSharedBufferSource): Uint8Array =>
  ArrayBuffer.isView(source) ? new Uint8Array(source.buffer, source.byteOffset, source.byteLength) : new Uint8Array(source);

/** Describes the colors the usual way, for pictures that were painted narrow. */
export const labelAsNarrow: NonNullable<VideoEncodingConfig['onEncodedPacket']> = (_, meta) => {
  const config = meta?.decoderConfig;
  if (!config) {
    return;
  }
  config.colorSpace = COLOR_SPACE;
  if (config.description) {
    try {
      config.description = labelColors(toBytes(config.description)).slice().buffer;
    } catch {
      // The file around it still describes the colors right
    }
  }
};

/**
 * Whether this browser saves colors from 0 to 255 instead of the usual 16 to 235. Chrome on Android does,
 * and many apps then show dark parts too dark and bright parts too bright.
 */
export const savesFullRange = async (width: number, height: number, config: VideoEncodingConfig): Promise<boolean> => {
  let isFull = false;
  const canvas = document.createElement('canvas');
  Object.assign(canvas, { width, height });
  canvas.getContext('2d')?.fillRect(0, 0, width, height);
  const output = new Output({ format: new Mp4OutputFormat(), target: new BufferTarget() });
  const pictures = new CanvasSource(canvas, {
    ...config,
    onEncodedPacket: (_, meta) => {
      isFull ||= meta?.decoderConfig?.colorSpace?.fullRange === true;
    },
  });
  output.addVideoTrack(pictures);
  try {
    await output.start();
    await pictures.add(0, 1 / 30);
    await output.finalize();
  } catch {
    await output.cancel().catch(() => undefined);
  }
  return isFull;
};

/** Safari saves the usual range but describes it as the full one, so there only the label has to change. */
export const hasWrongLabel = (): boolean => navigator.vendor.startsWith('Apple');
