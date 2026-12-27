import { sumBy } from 'lodash-es';

const HEADER = 44;

/** One channel of sound as a file that everything can read. */
export const makeWave = (parts: Int16Array<ArrayBuffer>[], rate: number): Blob => {
  const samples = sumBy(parts, 'length');
  const header = new DataView(new ArrayBuffer(HEADER));
  const write = (at: number, text: string) => [...text].forEach((letter, index) => header.setUint8(at + index, letter.charCodeAt(0)));
  write(0, 'RIFF');
  header.setUint32(4, HEADER - 8 + samples * 2, true);
  write(8, 'WAVEfmt ');
  header.setUint32(16, 16, true);
  header.setUint16(20, 1, true);
  header.setUint16(22, 1, true);
  header.setUint32(24, rate, true);
  header.setUint32(28, rate * 2, true);
  header.setUint16(32, 2, true);
  header.setUint16(34, 16, true);
  write(36, 'data');
  header.setUint32(40, samples * 2, true);
  return new Blob([header.buffer, ...parts], { type: 'audio/wav' });
};
