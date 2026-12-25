import { clamp } from 'lodash-es';
import {
  ALL_FORMATS,
  AudioBufferSink,
  BlobSource,
  CanvasSink,
  EncodedPacketSink,
  Input,
  VideoSampleSink,
  type InputAudioTrack,
  type InputVideoTrack,
} from 'mediabunny';
import { STRIP_COLUMNS } from './strips';
import { PEAKS_PER_SECOND, toTicks, type Media, type MediaProblem } from './types';

/** A file that is ready to be read. */
export interface OpenMedia {
  input: Input;
  video: InputVideoTrack | null;
  audio: InputAudioTrack | null;
  /** When the first picture shows, in seconds. Some cameras start a little after zero. */
  firstPicture: number;
}

export type MediaInfo = Pick<Media, 'kind' | 'duration' | 'width' | 'height' | 'hasSound'>;

export class MediaError extends Error {
  constructor(readonly problem: MediaProblem) {
    super(problem);
    this.name = 'MediaError';
  }
}

const STRIP_HEIGHT = 160;
const MAX_STRIP_PICTURES = 120;
/** How much of each file stays in memory. A trip can have a hundred clips open at once. */
const CACHE_BYTES = 2 ** 21;
const FIRST_FRAME_WAIT_MS = 10_000;
/** Where the kind of color sits in an HEVC file's settings, and its value for 4:2:2. */
const HEVC_CHROMA_BYTE = 16;
const CHROMA_422 = 2;

export const MEDIA_ACCEPT = 'video/*,audio/*,.mp4,.mov,.m4v,.mkv,.webm,.mp3,.m4a,.wav,.aac,.flac,.ogg';

const canUseVideo = (): boolean => 'VideoDecoder' in window && 'AudioDecoder' in window;

export const openMedia = async (file: Blob): Promise<OpenMedia> => {
  const input = new Input({ formats: ALL_FORMATS, source: new BlobSource(file, { maxCacheSize: CACHE_BYTES }) });
  try {
    const [video, audio] = await Promise.all([input.getPrimaryVideoTrack(), input.getPrimaryAudioTrack()]);
    return {
      input,
      video,
      audio: audio && (await audio.canDecode()) ? audio : null,
      firstPicture: video ? await video.getFirstTimestamp() : 0,
    };
  } catch {
    input.dispose();
    throw new MediaError(canUseVideo() ? 'format' : 'browser');
  }
};

const isHevc422 = async (track: InputVideoTrack): Promise<boolean> => {
  const description = (await track.getDecoderConfig().catch(() => null))?.description;
  if (!description || (await track.getCodec()) !== 'hevc') {
    return false;
  }
  const bytes = ArrayBuffer.isView(description)
    ? new Uint8Array(description.buffer, description.byteOffset, description.byteLength)
    : new Uint8Array(description);
  return (bytes[HEVC_CHROMA_BYTE] & 3) === CHROMA_422;
};

/** Browsers can say they play something and then fail, so a real picture is read. */
const canShow = async (track: InputVideoTrack): Promise<boolean> => {
  if (!(await track.canDecode())) {
    return false;
  }
  const frames = new VideoSampleSink(track).samples();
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
    return true;
  } catch {
    return false;
  } finally {
    window.clearTimeout(timer);
    void frames.return(undefined).catch(() => undefined);
  }
};

export const inspectMedia = async ({ input, video, audio }: OpenMedia): Promise<MediaInfo> => {
  if (!canUseVideo()) {
    throw new MediaError('browser');
  }
  if (video) {
    if ((await video.getCodec()) === null) {
      throw new MediaError('format');
    }
    if (!(await canShow(video))) {
      throw new MediaError((await isHevc422(video)) ? 'chroma' : 'device');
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
  };
};

/** Small pictures for the timeline, in rows on one image. */
export const makeStrip = async (track: InputVideoTrack, seconds: number, waitForTurn: () => Promise<void>): Promise<{ strip: Blob; stripCount: number } | null> => {
  const count = clamp(Math.ceil(seconds), 1, MAX_STRIP_PICTURES);
  const width = Math.max(2, Math.round((STRIP_HEIGHT * (await track.getDisplayWidth())) / (await track.getDisplayHeight())));
  const packets = new EncodedPacketSink(track);

  // Key frames can be read without the ones before them, which is many times faster
  const getTimes = async function* () {
    for (let index = 0; index < count; index += 1) {
      await waitForTurn();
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
  let index = 0;
  for await (const picture of sink.canvasesAtTimestamps(getTimes())) {
    if (picture) {
      context.drawImage(picture.canvas, (index % STRIP_COLUMNS) * width, Math.floor(index / STRIP_COLUMNS) * STRIP_HEIGHT);
    }
    index += 1;
  }
  const strip = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.8));
  return strip && { strip, stripCount: count };
};

export const makePeaks = async (track: InputAudioTrack, seconds: number, waitForTurn: () => Promise<void>): Promise<Uint8Array> => {
  const peaks = new Uint8Array(Math.max(1, Math.ceil(seconds * PEAKS_PER_SECOND)));
  for await (const { buffer, timestamp } of new AudioBufferSink(track).buffers()) {
    await waitForTurn();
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
