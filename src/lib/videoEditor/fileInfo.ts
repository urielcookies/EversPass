import type { InputAudioTrack, InputVideoTrack } from 'mediabunny';
import { findFileRate } from './frameRates';
import { readLink } from './linkedFiles';
import type { OpenMedia } from './media';
import { readFilmedAt } from './sortMedia';
import { loadFile } from './storage';
import type { Media } from './types';

/** What a file knows about itself. Whatever it doesn't say is missing. */
export interface FileInfo {
  time?: number;
  /** Whether the file itself says when it was filmed. Without that, the time is only when it was saved. */
  isFilmed?: boolean;
  width?: number;
  height?: number;
  /** Pictures a second. */
  rate?: number;
  pictureFormat?: string;
  /** How finely it tells colors apart: 8 or 10. */
  bits?: number;
  soundFormat?: string;
  sampleRate?: number;
  channels?: number;
}

const VIDEO_NAMES: Record<string, string> = { avc: 'H.264', hevc: 'HEVC', vp8: 'VP8', vp9: 'VP9', av1: 'AV1', prores: 'ProRes' };
const SOUND_NAMES: Record<string, string> = { aac: 'AAC', opus: 'Opus', mp3: 'MP3', vorbis: 'Vorbis', flac: 'FLAC', ac3: 'Dolby Digital', eac3: 'Dolby Digital Plus', dts: 'DTS', truehd: 'Dolby TrueHD' };
/** Photos are kept no larger than this, so only their file knows their real size. */
const LARGEST_KEPT = 4096;
/** Cameras are never further from one of the usual rates than this part of it. */
const NEAR = 0.01;

/** H.264 only writes the bits after its settings, and older kinds always have 8. */
const readAvcBits = (bytes: Uint8Array): number | undefined => {
  if ([66, 77, 88].includes(bytes[1])) {
    return 8;
  }
  let at = 5;
  for (const mask of [31, 255]) {
    const count = bytes[at] & mask;
    at += 1;
    for (let index = 0; index < count; index += 1) {
      at += 2 + bytes[at] * 256 + bytes[at + 1];
    }
  }
  return at + 1 < bytes.length ? (bytes[at + 1] & 7) + 8 : undefined;
};

const readBits = async (track: InputVideoTrack): Promise<number | undefined> => {
  const config = await track.getDecoderConfig();
  const codec = await track.getCodec();
  if (codec === 'vp9' || codec === 'av1') {
    return Number(config?.codec.split('.')[3]) || undefined;
  }
  const description = config?.description;
  if (!description || (codec !== 'hevc' && codec !== 'avc')) {
    return undefined;
  }
  const bytes = ArrayBuffer.isView(description) ? new Uint8Array(description.buffer, description.byteOffset, description.byteLength) : new Uint8Array(description);
  return codec === 'avc' ? readAvcBits(bytes) : (bytes[17] & 7) + 8;
};

const readRate = async (track: InputVideoTrack, open: OpenMedia): Promise<number | undefined> => {
  const { averagePacketRate: rate } = await track.computePacketStats(120);
  if (!(rate > 0)) {
    return undefined;
  }
  const usual = await findFileRate(open);
  return Math.abs(usual - rate) / usual < NEAR ? usual : rate;
};

/** One thing that can't be read shouldn't hide the others. */
const orNothing = <T>(reading: Promise<T>): Promise<T | undefined> => reading.catch(() => undefined);

const readVideo = async (track: InputVideoTrack, open: OpenMedia): Promise<FileInfo> => {
  const [codec, bits, rate] = await Promise.all([orNothing(track.getCodec()), orNothing(readBits(track)), orNothing(readRate(track, open))]);
  return { pictureFormat: codec ? VIDEO_NAMES[codec] : undefined, bits, rate };
};

const readSound = async (track: InputAudioTrack): Promise<FileInfo> => {
  const [codec, sampleRate, channels] = await Promise.all([orNothing(track.getCodec()), orNothing(track.getSampleRate()), orNothing(track.getNumberOfChannels())]);
  return { soundFormat: codec ? (SOUND_NAMES[codec] ?? 'PCM') : undefined, sampleRate, channels };
};

const readPhoto = async ({ width, height }: Media, file: Blob | null): Promise<FileInfo> => {
  const pictureFormat = file?.type.startsWith('image/') ? file.type.slice('image/'.length).toUpperCase() : undefined;
  if (!file || Math.max(width, height) < LARGEST_KEPT) {
    return { width, height, pictureFormat };
  }
  const whole = await orNothing(createImageBitmap(file, { imageOrientation: 'from-image' }));
  const size = whole && { width: whole.width, height: whole.height };
  whole?.close();
  return { ...size, pictureFormat };
};

const findFile = async ({ id, size }: Media): Promise<Blob | null> => {
  const stored = await loadFile(id);
  const linked = stored?.link && (await readLink(stored.link, size));
  return stored?.file ?? (linked instanceof Blob ? linked : null);
};

/** When a clip was filmed, and whether the file itself says so. */
export const readFilmedTime = async (media: Media, open: OpenMedia | undefined): Promise<Pick<FileInfo, 'time' | 'isFilmed'>> => {
  const file = (await orNothing(findFile(media))) ?? null;
  const filmedAt = open && file && media.kind !== 'music' ? await readFilmedAt(open, file) : null;
  // The list goes by the time it already knows, so this shows the same
  return { time: media.filmedAt ?? filmedAt ?? undefined, isFilmed: filmedAt !== null };
};

/** Reads it on this device. Nothing of it is sent or saved. */
export const readFileInfo = async (media: Media, open: OpenMedia | undefined): Promise<FileInfo> => {
  const file = (await orNothing(findFile(media))) ?? null;
  // The copy of a clip has a format of its own
  const video = open?.original?.track ?? open?.video;
  const audio = media.kind === 'picture' ? null : await orNothing(open?.input.getPrimaryAudioTrack() ?? Promise.resolve(null));
  return {
    ...(await readFilmedTime(media, open)),
    ...(media.kind === 'picture' ? await readPhoto(media, file) : media.kind === 'video' && { width: media.width, height: media.height }),
    ...(media.kind === 'video' && open && video && (await readVideo(video, open))),
    ...(audio && (await readSound(audio))),
  };
};
