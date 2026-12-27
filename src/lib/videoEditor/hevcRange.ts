/** Where the list of settings begins in an HEVC file's description, and the kind of settings with the range of its colors. */
const LISTS_AT = 22;
const SPS = 33;

/** Reads settings bit by bit, the way HEVC writes them. */
class Bits {
  at = 0;

  constructor(readonly bytes: Uint8Array) {}

  read(count: number): number {
    let value = 0;
    for (let index = 0; index < count; index += 1) {
      value = value * 2 + ((this.bytes[this.at >> 3] >> (7 - (this.at & 7))) & 1);
      this.at += 1;
    }
    return value;
  }

  flag(): boolean {
    return this.read(1) === 1;
  }

  /** Small numbers take fewer bits. */
  number(): number {
    let zeros = 0;
    while (zeros < 32 && !this.flag()) {
      zeros += 1;
    }
    return 2 ** zeros - 1 + this.read(zeros);
  }
}

/** Two zeros in a row get a 3 after them, so they can't look like the start of something else. */
const unescape = (bytes: Uint8Array): Uint8Array => {
  const result: number[] = [];
  bytes.forEach((byte, index) => {
    if (!(byte === 3 && index > 1 && bytes[index - 1] === 0 && bytes[index - 2] === 0)) {
      result.push(byte);
    }
  });
  return Uint8Array.from(result);
};

const escape = (bytes: Uint8Array): Uint8Array => {
  const result: number[] = [];
  let zeros = 0;
  bytes.forEach((byte) => {
    if (zeros === 2 && byte <= 3) {
      result.push(3);
      zeros = 0;
    }
    result.push(byte);
    zeros = byte === 0 ? zeros + 1 : 0;
  });
  return Uint8Array.from(result);
};

const skipProfile = (bits: Bits, layers: number): void => {
  bits.at += 96;
  const present = Array.from({ length: layers }, () => ({ profile: bits.flag(), level: bits.flag() }));
  if (layers > 0) {
    bits.at += (8 - layers) * 2;
  }
  present.forEach(({ profile, level }) => {
    bits.at += (profile ? 88 : 0) + (level ? 8 : 0);
  });
};

const skipScaling = (bits: Bits): void => {
  for (let size = 0; size < 4; size += 1) {
    for (let matrix = 0; matrix < 6; matrix += size === 3 ? 3 : 1) {
      if (!bits.flag()) {
        bits.number();
      } else {
        const count = Math.min(64, 1 << (4 + size * 2)) + (size > 1 ? 1 : 0);
        for (let index = 0; index < count; index += 1) {
          bits.number();
        }
      }
    }
  }
};

const skipReferences = (bits: Bits): void => {
  const count = bits.number();
  let before = 0;
  for (let index = 0; index < count; index += 1) {
    if (index > 0 && bits.flag()) {
      bits.flag();
      bits.number();
      let kept = 0;
      for (let picture = 0; picture <= before; picture += 1) {
        const isUsed = bits.flag();
        kept += isUsed || bits.flag() ? 1 : 0;
      }
      before = kept;
    } else {
      before = bits.number() + bits.number();
      for (let picture = 0; picture < before; picture += 1) {
        bits.number();
        bits.flag();
      }
    }
  }
};

/** The place of the bit that says colors go from 0 to 1023, or null when it isn't written. */
const findRangeBit = (bits: Bits): number | null => {
  bits.at = 16 + 4;
  const layers = bits.read(3);
  bits.flag();
  skipProfile(bits, layers);
  bits.number();
  if (bits.number() === 3) {
    bits.flag();
  }
  bits.number();
  bits.number();
  if (bits.flag()) {
    [0, 1, 2, 3].forEach(() => bits.number());
  }
  bits.number();
  bits.number();
  const orderBits = bits.number() + 4;
  for (let layer = bits.flag() ? 0 : layers; layer <= layers; layer += 1) {
    [0, 1, 2].forEach(() => bits.number());
  }
  [0, 1, 2, 3, 4, 5].forEach(() => bits.number());
  if (bits.flag() && bits.flag()) {
    skipScaling(bits);
  }
  bits.at += 2;
  if (bits.flag()) {
    bits.at += 8;
    bits.number();
    bits.number();
    bits.flag();
  }
  skipReferences(bits);
  if (bits.flag()) {
    const count = bits.number();
    bits.at += count * (orderBits + 1);
  }
  bits.at += 2;
  if (!bits.flag()) {
    return null;
  }
  if (bits.flag() && bits.read(8) === 255) {
    bits.at += 32;
  }
  if (bits.flag()) {
    bits.flag();
  }
  if (!bits.flag()) {
    return null;
  }
  bits.at += 3;
  return bits.at < bits.bytes.length * 8 ? bits.at : null;
};

/** The numbers HEVC has for the colors a video says it has. */
export interface ColorNumbers {
  primaries: number;
  transfer: number;
  matrix: number;
}

const toBits = (value: number, count: number): number[] => Array.from({ length: count }, (_, index) => (value >> (count - 1 - index)) & 1);

/** Writes other colors behind the bit for the range, and makes room for them when there were none. */
const writeColors = (bytes: Uint8Array, rangeAt: number, { primaries, transfer, matrix }: ColorNumbers): Uint8Array => {
  const bits = [...bytes].flatMap((byte) => toBits(byte, 8));
  const colors = [1, ...toBits(primaries, 8), ...toBits(transfer, 8), ...toBits(matrix, 8)];
  bits.splice(rangeAt + 1, bits[rangeAt + 1] === 1 ? colors.length : 1, ...colors);
  // Settings end with a 1 and then zeros, so more of those change nothing
  while (bits.length % 8 !== 0) {
    bits.push(0);
  }
  return Uint8Array.from({ length: bits.length / 8 }, (_, index) => bits.slice(index * 8, index * 8 + 8).reduce((value, bit) => value * 2 + bit, 0));
};

/**
 * Chrome on a Mac cuts off the brightest parts of videos whose colors go from 0 to 1023.
 * Saying that they go from 64 to 940 brings every value through untouched. Null means there was nothing to change.
 * Some browsers only look at the colors in here, so those can be changed too.
 */
export const hideFullRange = (description: Uint8Array, colors?: ColorNumbers): Uint8Array<ArrayBuffer> | null => {
  const parts: Uint8Array[] = [description.slice(0, LISTS_AT + 1)];
  let at = LISTS_AT + 1;
  let hasChanged = false;
  for (let list = 0; list < description[LISTS_AT]; list += 1) {
    const kind = description[at] & 63;
    const count = description[at + 1] * 256 + description[at + 2];
    parts.push(description.slice(at, at + 3));
    at += 3;
    for (let index = 0; index < count; index += 1) {
      const length = description[at] * 256 + description[at + 1];
      let unit: Uint8Array = description.slice(at + 2, at + 2 + length);
      at += 2 + length;
      if (kind === SPS) {
        let bytes = unescape(unit);
        const place = findRangeBit(new Bits(bytes));
        const mask = place === null ? 0 : 128 >> (place & 7);
        if (place !== null && bytes[place >> 3] & mask) {
          bytes[place >> 3] &= ~mask;
          hasChanged = true;
        }
        if (place !== null && colors) {
          bytes = writeColors(bytes, place, colors);
          hasChanged = true;
        }
        unit = hasChanged ? escape(bytes) : unit;
      }
      parts.push(Uint8Array.of(unit.length >> 8, unit.length & 255), unit);
    }
  }
  if (!hasChanged) {
    return null;
  }
  const result = new Uint8Array(parts.reduce((sum, { length }) => sum + length, 0));
  let place = 0;
  parts.forEach((part) => {
    result.set(part, place);
    place += part.length;
  });
  return result;
};
