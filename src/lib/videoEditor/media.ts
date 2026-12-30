import { clamp } from 'lodash-es';
import {
  ALL_FORMATS,
  AudioBufferSink,
  BlobSource,
  CanvasSink,
  EncodedPacketSink,
  Input,
  VideoSampleSink,
  BufferTarget,
  CanvasSource,
  canEncodeVideo,
  Mp4OutputFormat,
  Output,
  type InputAudioTrack,
  type InputVideoTrack,
  type VideoEncodingConfig,
} from 'mediabunny';
import { prepareAac } from './aacReading';
import { addPicture } from './addPicture';
import { checkColors, savesMixedColors } from './colorCheck';
import { describeConfig, getDecoderSize } from './decoders';
import { findLog } from './log';
import { keepAllDetail, type Range } from './preciseColor';
import { readGently, readKeyFrames } from './gentleReader';
import { isAppleTouch, isComputer, isTooSmallFor8K, LARGEST_4K } from './limits';
import { borrowDecoder, isDecoderWanted, readPictures, waitUntilWanted } from './opening';
import { createPainter } from './painter';
import { createPlaneWriter, PLANE_STEP } from './planeWriter';
import { canDecodeSoftly } from './softDecoder';
import type { Motion } from './steady';
import { STRIP_COLUMNS } from './strips';
import { PICTURE_DURATION } from './timeline';
import { PEAKS_PER_SECOND, toTicks, type Clip, type LogKind, type Media, type MediaProblem } from './types';

/** A file that is ready to be read. */
export interface OpenMedia {
  input: Pick<Input, 'dispose' | 'getPrimaryAudioTrack'>;
  video: InputVideoTrack | null;
  audio: InputAudioTrack | null;
  /** When the first picture shows, in seconds. Some cameras start a little after zero. */
  firstPicture: number;
  /** The small version of it, when that is ready. */
  copy?: OpenMedia;
  /** Photos have this instead of a video. */
  picture?: ImageBitmap;
  log?: LogKind;
  /** Its pictures keep all ten bits, and only the painter knows how to read those. */
  deep?: Range;
  /** How the camera moved, and its sound with less noise, when those were made. */
  motion?: Motion;
  cleanAudio?: InputAudioTrack;
  /** What was filmed, when this device can't read it. The video is then its copy, once that is ready. */
  original?: { file: Blob; track: InputVideoTrack };
}

export type MediaInfo = Pick<Media, 'kind' | 'duration' | 'width' | 'height' | 'hasSound' | 'log' | 'isUnreadable'>;

export class MediaError extends Error {
  constructor(readonly problem: MediaProblem, cause?: unknown) {
    super(problem, { cause });
    this.name = 'MediaError';
  }
}

const STRIP_HEIGHT = 160;
const MAX_STRIP_PICTURES = 120;
/** How much of each file stays in memory. A trip can have a hundred clips open at once. */
const CACHE_BYTES = 2 ** 21;
const FIRST_FRAME_WAIT_MS = 10_000;
const COPY_SIDE = 640;
/** Seconds between key frames. Short, so any moment is quick to reach. */
const COPY_KEY_FRAMES = 1 / 3;
/** Pictures closer together than this, in seconds, are left out. */
const COPY_SPACING = 1 / 32;
const COPY_BITRATE = 1_500_000;
/** Copies are made in memory, so long videos get smaller ones. */
const LONG_VIDEO = 180;
const LONG_COPY_BITRATE = 800_000;
/** Where the kind of color sits in an HEVC file's settings, and its value for 4:2:2. */
const HEVC_CHROMA_BYTE = 16;
const CHROMA_422 = 2;
/** The same for H.264, which has a profile for it. */
const AVC_PROFILE_BYTE = 1;
const AVC_422_PROFILE = 122;

const SOUND_ENDINGS = ['.mp3', '.m4a', '.wav', '.aac', '.flac', '.ogg'];
/** iPhones and iPads take "audio/*" for videos, so they gray out songs and offer the camera. */
export const SOUND_ACCEPT = isAppleTouch ? SOUND_ENDINGS.join() : 'audio/*';
export const MEDIA_ACCEPT = `video/*,audio/*,image/*,.mp4,.mov,.m4v,.mkv,.webm,${SOUND_ENDINGS.join()}`;

/** Kinds of video that already showed a picture. Clips from one camera are all the same kind. */
const shownKinds = new Set<string>();

/** Lets background work wait while the device is needed for something else. */
export interface Turns {
  wait: () => Promise<void>;
  isPaused: () => boolean;
}

const canUseVideo = (): boolean => 'VideoDecoder' in window && 'AudioDecoder' in window;

const isAndroid = navigator.userAgent.includes('Android');
/** Smaller files fit in the browser's buffer, and then it closes them right away. */
const SMALL_FILE = 3 * 2 ** 20;

export interface HeldFile {
  file: File;
  letGo: () => void;
}

/**
 * Android's photo picker can give a file a new date when nothing keeps it open, and browsers refuse
 * a file whose date changed. So it stays open until there's a copy, or for as long as it's used.
 */
export const holdFile = async (file: File): Promise<HeldFile> => {
  const plain = { file, letGo: () => undefined };
  if (!isAndroid) {
    return plain;
  }
  try {
    if (file.size <= SMALL_FILE) {
      return { ...plain, file: new File([await file.arrayBuffer()], file.name, { type: file.type, lastModified: file.lastModified }) };
    }
    const reader = file.stream().getReader();
    await reader.read();
    return { file, letGo: () => void reader.cancel().catch(() => undefined) };
  } catch {
    // Adding it says what is wrong
    return plain;
  }
};

/** Phones can refuse to give out a file, and then nothing is wrong with the file itself. */
export const canRead = (file: Blob): Promise<boolean> =>
  file
    .slice(0, 64)
    .arrayBuffer()
    .then(() => true, () => false);

export const openMedia = async (file: Blob): Promise<OpenMedia> => {
  const input = new Input({ formats: ALL_FORMATS, source: new BlobSource(file, { maxCacheSize: CACHE_BYTES }) });
  try {
    const [video, audio] = await Promise.all([input.getPrimaryVideoTrack(), input.getPrimaryAudioTrack()]);
    if (audio && (await audio.getCodec()) === 'aac') {
      await prepareAac();
    }
    return {
      input,
      video,
      audio: audio && (await audio.canDecode()) ? audio : null,
      firstPicture: video ? await video.getFirstTimestamp() : 0,
    };
  } catch (error) {
    input.dispose();
    throw new MediaError(canUseVideo() ? 'format' : 'browser', error);
  }
};

/** Ten bits have to be read in their own way from the first picture on. */
export const prepareLog = async (open: OpenMedia, log: LogKind | null | undefined): Promise<void> => {
  open.log = log ?? undefined;
  if (open.video && !open.original) {
    open.deep = (await keepAllDetail(open.video, Boolean(log))) ?? undefined;
  }
};

export const readLog = async ({ video, original }: OpenMedia, file: Blob): Promise<LogKind | null> =>
  video || original ? findLog(file).catch(() => null) : null;

/** Everything that shows pictures then uses the copy, and nothing does until there is one. */
export const playOnlyCopy = (open: OpenMedia, file: Blob): void => {
  if (open.video) {
    open.original = { file, track: open.video };
    open.video = null;
  }
};

export const addCopy = (open: OpenMedia, small: OpenMedia): void => {
  open.copy = small;
  if (open.original) {
    open.video = small.video;
  }
};

/** What a clip sounds like, which can be the version with less noise. */
export const getSound = (media: OpenMedia | undefined, clip: Clip): InputAudioTrack | null => (clip.hasCleanVoice && media?.cleanAudio) || (media?.audio ?? null);

export const getTrackSize = async (track: InputVideoTrack): Promise<number> => {
  const config = await track.getDecoderConfig();
  return config ? getDecoderSize(config) : 1;
};

const is422 = async (track: InputVideoTrack): Promise<boolean> => {
  const description = (await track.getDecoderConfig().catch(() => null))?.description;
  const codec = await track.getCodec();
  if (!description || (codec !== 'hevc' && codec !== 'avc')) {
    return false;
  }
  const bytes = ArrayBuffer.isView(description)
    ? new Uint8Array(description.buffer, description.byteOffset, description.byteLength)
    : new Uint8Array(description);
  return codec === 'hevc' ? (bytes[HEVC_CHROMA_BYTE] & 3) === CHROMA_422 : bytes[AVC_PROFILE_BYTE] === AVC_422_PROFILE;
};

/** Browsers can say they play something and then fail, so a real picture is read. */
const canShow = async (track: InputVideoTrack): Promise<boolean> => {
  if (!(await track.canDecode())) {
    return false;
  }
  const config = await track.getDecoderConfig();
  const kind = config && describeConfig(config);
  if (kind && shownKinds.has(kind)) {
    return true;
  }
  const loan = await borrowDecoder(config ? getDecoderSize(config) : 1);
  const frames = isAppleTouch ? readGently(track, 0) : new VideoSampleSink(track).samples();
  let timer: number | undefined;
  const giveUp = new Promise<null>((resolve) => {
    timer = window.setTimeout(() => resolve(null), FIRST_FRAME_WAIT_MS);
  });
  try {
    const first = await Promise.race([frames.next(), giveUp]);
    if (!first || first.done) {
      return false;
    }
    first.value.close();
    if (kind) {
      shownKinds.add(kind);
    }
    return true;
  } catch {
    return false;
  } finally {
    window.clearTimeout(timer);
    await frames.return(undefined).catch(() => undefined);
    loan.giveBack();
  }
};

/** Larger photos would only fill the memory, since no video is that sharp. */
const LARGEST_PHOTO = 4096;

export const isSound = (file: Blob): boolean => file.type.startsWith('audio/') || (file instanceof File && SOUND_ENDINGS.some((ending) => file.name.toLowerCase().endsWith(ending)));

export const isPhoto = (file: Blob): boolean => file.type.startsWith('image/') || (file instanceof File && /\.(jpe?g|png|webp|heic|heif|avif)$/i.test(file.name));

export const openPhoto = async (file: Blob): Promise<OpenMedia> => {
  const whole = await createImageBitmap(file, { imageOrientation: 'from-image' }).catch(() => {
    throw new MediaError('picture');
  });
  const scale = LARGEST_PHOTO / Math.max(whole.width, whole.height);
  const picture =
    scale >= 1
      ? whole
      : await createImageBitmap(whole, { resizeWidth: Math.round(whole.width * scale), resizeHeight: Math.round(whole.height * scale), resizeQuality: 'high' });
  if (picture !== whole) {
    whole.close();
  }
  return { input: { dispose: () => picture.close(), getPrimaryAudioTrack: async () => null }, video: null, audio: null, firstPicture: 0, picture };
};

/** The photo as it shows on the timeline. */
export const makePhotoStrip = async (picture: ImageBitmap): Promise<{ strip: Blob; stripCount: number } | null> => {
  const canvas = document.createElement('canvas');
  canvas.height = STRIP_HEIGHT;
  canvas.width = Math.max(2, Math.round((STRIP_HEIGHT * picture.width) / picture.height));
  canvas.getContext('2d')?.drawImage(picture, 0, 0, canvas.width, canvas.height);
  const strip = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.85));
  return strip && { strip, stripCount: 1 };
};

/** Risky files are ones that could close the page. */
export const inspectMedia = async ({ input, video, audio, picture }: OpenMedia, allowsRisky = false): Promise<MediaInfo> => {
  if (picture) {
    return { kind: 'picture', duration: PICTURE_DURATION, width: picture.width, height: picture.height, hasSound: false };
  }
  if (!canUseVideo()) {
    throw new MediaError('browser');
  }
  let isUnreadable = false;
  if (video) {
    if ((await video.getCodec()) === null) {
      throw new MediaError('format');
    }
    if (isTooSmallFor8K && !allowsRisky && (await video.getCodedWidth()) * (await video.getCodedHeight()) > LARGEST_4K) {
      throw new MediaError('memory');
    }
    if (!(await canShow(video))) {
      isUnreadable = await is422(video);
      if (!isUnreadable) {
        const isMissingHevc = isComputer && (await video.getCodec()) === 'hevc' && !(await video.canDecode());
        throw new MediaError(isMissingHevc ? 'hevc' : 'device');
      }
      if (!(await canDecodeSoftly())) {
        throw new MediaError('chroma');
      }
    }
  } else if (!audio) {
    throw new MediaError((await input.getPrimaryAudioTrack()) ? 'device' : 'empty');
  }
  const duration = toTicks(await (video ?? audio)!.computeDuration());
  if (duration <= 0) {
    throw new MediaError('empty');
  }
  return {
    kind: video ? 'video' : 'music',
    duration,
    width: video ? await video.getDisplayWidth() : 0,
    height: video ? await video.getDisplayHeight() : 0,
    hasSound: audio !== null,
    ...(isUnreadable && { isUnreadable }),
  };
};

/** Small pictures for the timeline, in rows on one image. */
export const makeStrip = async (track: InputVideoTrack, seconds: number, turns: Turns, isDeep = false): Promise<{ strip: Blob; stripCount: number } | null> => {
  const count = clamp(Math.ceil(seconds), 1, MAX_STRIP_PICTURES);
  const width = Math.max(2, Math.round((STRIP_HEIGHT * (await track.getDisplayWidth())) / (await track.getDisplayHeight())));
  const packets = new EncodedPacketSink(track);

  // Key frames can be read without the ones before them, which is many times faster
  const getTimes = async function* (from: number) {
    for (let index = from; index < count; index += 1) {
      if (index > from && (turns.isPaused() || isDecoderWanted())) {
        return;
      }
      const wanted = ((index + 0.5) / count) * seconds;
      const packet = (await packets.getKeyPacket(wanted, { metadataOnly: true })) ?? (await packets.getFirstPacket({ metadataOnly: true }));
      yield packet?.timestamp ?? 0;
    }
  };

  const canvas = document.createElement('canvas');
  canvas.width = width * Math.min(count, STRIP_COLUMNS);
  canvas.height = STRIP_HEIGHT * Math.ceil(count / STRIP_COLUMNS);
  const context = canvas.getContext('2d', { alpha: false });
  if (!context) {
    return null;
  }
  const sink = new CanvasSink(track, { width, height: STRIP_HEIGHT, fit: 'cover', poolSize: 2 });
  // Only the painter knows how to read ten bits
  const own = document.createElement('canvas');
  Object.assign(own, { width, height: STRIP_HEIGHT });
  const painter = isDeep ? createPainter(own, true) : null;
  const getPictures = async function* (from: number) {
    if (painter) {
      for await (const sample of new VideoSampleSink(track).samplesAtTimestamps(getTimes(from))) {
        if (sample) {
          painter.paint(sample, 'fill');
          sample.close();
        }
        yield sample && { canvas: own };
      }
      return;
    }
    if (!isAppleTouch) {
      yield* sink.canvasesAtTimestamps(getTimes(from));
      return;
    }
    const small = document.createElement('canvas');
    Object.assign(small, { width, height: STRIP_HEIGHT });
    for await (const sample of readKeyFrames(track, getTimes(from))) {
      sample.draw(small.getContext('2d')!, 0, 0, width, STRIP_HEIGHT);
      sample.close();
      yield { canvas: small };
    }
  };
  const size = await getTrackSize(track);
  let index = 0;
  while (index < count) {
    await turns.wait();
    const from = index;
    for await (const picture of readPictures(size, () => getPictures(from))) {
      if (picture) {
        context.drawImage(picture.canvas, (index % STRIP_COLUMNS) * width, Math.floor(index / STRIP_COLUMNS) * STRIP_HEIGHT);
      }
      index += 1;
    }
    if (index === from) {
      painter?.dispose();
      return null;
    }
  }
  painter?.dispose();
  const strip = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.8));
  return strip && { strip, stripCount: count };
};

/** A small version of a video for following a finger, or null when this browser can't make one. */
export const makeCopy = async (track: InputVideoTrack, seconds: number, turns: Turns): Promise<Blob | null> => {
  const [fullWidth, fullHeight] = [await track.getDisplayWidth(), await track.getDisplayHeight()];
  const scale = Math.min(1, COPY_SIDE / Math.max(fullWidth, fullHeight));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(2, Math.round((fullWidth * scale) / 2) * 2);
  canvas.height = Math.max(2, Math.round((fullHeight * scale) / 2) * 2);
  const bitrate = seconds > LONG_VIDEO ? LONG_COPY_BITRATE : COPY_BITRATE;
  // The device's own encoder counts as a decoder on some tablets
  const hardwareAcceleration = 'prefer-software';
  if (!(await canEncodeVideo('avc', { width: canvas.width, height: canvas.height, bitrate, hardwareAcceleration }))) {
    return null;
  }
  const encoding: VideoEncodingConfig = {
    codec: 'avc',
    bitrate,
    hardwareAcceleration,
    keyFrameInterval: COPY_KEY_FRAMES,
    latencyMode: 'realtime',
  };
  const isMixed = await savesMixedColors(encoding);
  if (isMixed) {
    canvas.width = Math.max(PLANE_STEP, Math.round(canvas.width / PLANE_STEP) * PLANE_STEP);
  }

  const size = await getTrackSize(track);
  await checkColors();
  // The same drawing as the preview, so colors don't change when the finger stops
  const painter = createPainter(canvas, !isAppleTouch);
  const target = new BufferTarget();
  const output = new Output({ format: new Mp4OutputFormat(), target });
  const planes = isMixed ? createPlaneWriter(canvas, encoding) : null;
  const pictures = new CanvasSource(canvas, encoding);
  output.addVideoTrack(planes?.source ?? pictures);
  try {
    await output.start();
    const sink = new VideoSampleSink(track);
    let last = -Infinity;
    let isDone = false;
    while (!isDone) {
      await turns.wait();
      isDone = true;
      const from = Math.max(0, last);
      for await (const sample of readPictures(size, () => (isAppleTouch ? readGently(track, from) : sink.samples(from)), true)) {
        const { timestamp } = sample;
        const isKept = timestamp >= 0 && timestamp - last > COPY_SPACING;
        if (isKept) {
          painter.paint(sample, 'fill');
        }
        sample.close();
        if (isKept) {
          await (planes ? planes.add(timestamp, COPY_SPACING) : addPicture(pictures, timestamp, COPY_SPACING));
          last = timestamp;
          // Stays where it is while something plays, since starting again takes a moment
          if (turns.isPaused()) {
            await Promise.race([turns.wait(), waitUntilWanted()]);
          }
          if (isDecoderWanted()) {
            isDone = false;
            break;
          }
        }
      }
    }
    await output.finalize();
    return target.buffer && new Blob([target.buffer], { type: 'video/mp4' });
  } catch (error) {
    await output.cancel().catch(() => undefined);
    throw error;
  } finally {
    painter.dispose();
  }
};

export const makePeaks = async (track: InputAudioTrack, seconds: number, turns: Turns): Promise<Uint8Array> => {
  const peaks = new Uint8Array(Math.max(1, Math.ceil(seconds * PEAKS_PER_SECOND)));
  for await (const { buffer, timestamp } of new AudioBufferSink(track).buffers()) {
    await turns.wait();
    const samples = buffer.getChannelData(0);
    const perPeak = buffer.sampleRate / PEAKS_PER_SECOND;
    const first = timestamp * PEAKS_PER_SECOND;
    // Every eighth sample is plenty to see where it's loud
    for (let index = 0; index < samples.length; index += 8) {
      const place = Math.floor(first + index / perPeak);
      if (place >= 0 && place < peaks.length) {
        peaks[place] = Math.max(peaks[place], Math.min(255, Math.abs(samples[index]) * 255));
      }
    }
  }
  return peaks;
};
