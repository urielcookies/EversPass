import { clamp, range } from 'lodash-es';
import {
  AudioBufferSink,
  AudioBufferSource,
  BufferTarget,
  CanvasSource,
  canEncodeAudio,
  Mp4OutputFormat,
  Output,
  StreamTarget,
  VideoSampleSink,
  type InputAudioTrack,
  type InputVideoTrack,
  type VideoEncodingConfig,
} from 'mediabunny';
import { addPicture } from './addPicture';
import { checkColors, savesMixedColors } from './colorCheck';
import { hasWrongLabel, labelAsNarrow, savesFullRange } from './colorLabels';
import { AUDIO_BITRATE, getExportSize, getVideoBitrate, saveSpeed, type ExportSettings } from './exportSettings';
import { getSound, getTrackSize, type OpenMedia } from './media';
import { lendToEncoder, readPictures } from './opening';
import { createPainter, type Picture, type PictureCopy } from './painter';
import { createPlaneWriter } from './planeWriter';
import { findFileRate, findFrameRate, getMixture, getUneven } from './frameRates';
import { FrameComposer, ForwardReader, readBackward, readTrack, readUnreadable } from './frameComposer';
import { followLevels, getLevelPoints, isAudible, isPlainLevel } from './levels';
import { needsScene } from './scene';
import { closeSoftDecoder } from './softDecoder';
import { createClipVolume, createMix } from './sound';
import { readStretched } from './stretch';
import { changesSound, getLength, getMediaTime, getSpeed, getSpeedAt, getTopSpeed, getVideoClips } from './timeline';
import { TICKS_PER_SECOND, toSeconds, toTicks, type Clip, type Timeline } from './types';

type GetMedia = (id: string) => OpenMedia | undefined;

export interface ExportProgress {
  /** From 0 to 1. */
  done: number;
  secondsLeft: number | null;
}

interface ExportOptions {
  timeline: Timeline;
  getMedia: GetMedia;
  settings: ExportSettings;
  name: string;
  signal: AbortSignal;
  onProgress: (progress: ExportProgress) => void;
}

export const TEMPORARY_FOLDER = 'video-exports';
const SAMPLE_RATE = 48_000;
/** Sound is mixed in parts, because a long video's sound doesn't fit in a phone's memory. */
const PART_SECONDS = 10;
const PROGRESS_EVERY_MS = 250;
/** While the speed keeps changing, a frame is made of several pictures from this many on, and never of more than the most. */
const LEAST_MIXED = 1.1;
const MOST_MIXED = 5;

/** Removes finished files from earlier, which can be gigabytes. */
export const clearExports = async (): Promise<void> => {
  try {
    const root = await navigator.storage.getDirectory();
    await root.removeEntry(TEMPORARY_FOLDER, { recursive: true });
  } catch {
    // There was nothing to remove
  }
};

interface Destination {
  target: StreamTarget | BufferTarget;
  getFile: (name: string) => Promise<File>;
}

/** Writes to storage while it goes, so a long video doesn't have to fit in memory. */
const createDestination = async (): Promise<Destination> => {
  try {
    const root = await navigator.storage.getDirectory();
    const folder = await root.getDirectoryHandle(TEMPORARY_FOLDER, { create: true });
    const handle = await folder.getFileHandle(`${Date.now()}.mp4`, { create: true });
    const writable = await handle.createWritable();
    return {
      target: new StreamTarget(writable, { chunked: true }),
      getFile: async (name) => new File([await handle.getFile()], name, { type: 'video/mp4' }),
    };
  } catch {
    const target = new BufferTarget();
    return { target, getFile: async (name) => new File([target.buffer ?? new ArrayBuffer(0)], name, { type: 'video/mp4' }) };
  }
};

/** One clip's sound for a part of the video, as a single piece so it has no seams. */
const readSound = async (
  context: BaseAudioContext,
  audio: InputAudioTrack | null,
  from: number,
  to: number,
): Promise<{ buffer: AudioBuffer; from: number } | null> => {
  if (!audio) {
    return null;
  }
  let whole: AudioBuffer | null = null;
  for await (const { buffer, timestamp } of new AudioBufferSink(audio).buffers(from, to)) {
    whole ??= context.createBuffer(Math.min(2, buffer.numberOfChannels), Math.max(1, Math.ceil((to - from) * buffer.sampleRate)), buffer.sampleRate);
    const place = Math.round((timestamp - from) * buffer.sampleRate);
    for (let channel = 0; channel < whole.numberOfChannels; channel += 1) {
      const samples = buffer.getChannelData(channel).subarray(Math.max(0, -place), Math.max(0, whole.length - place));
      whole.copyToChannel(samples, channel, Math.max(0, place));
    }
  }
  return whole && { buffer: whole, from };
};

const mixPart = async (timeline: Timeline, getMedia: GetMedia, from: number, to: number): Promise<AudioBuffer> => {
  const context = new OfflineAudioContext(2, Math.max(1, Math.round((to - from) * SAMPLE_RATE)), SAMPLE_RATE);
  const mix = createMix(context);
  const length = toSeconds(getLength(timeline));
  for (const clip of timeline.clips) {
    const start = toSeconds(clip.start);
    const end = Math.min(length, start + toSeconds(clip.duration + (clip.tail ?? 0)));
    const media = getMedia(clip.mediaId);
    if (!media || !isAudible(timeline, clip) || end <= from || start >= to) {
      continue;
    }
    const plays = Math.max(from, start);
    const audio = getSound(media, clip);
    const sources: { source: AudioBufferSourceNode; at: number; skip: number }[] = [];
    const play = (buffer: AudioBuffer, at: number, skip = 0) => {
      const source = context.createBufferSource();
      source.buffer = buffer;
      sources.push({ source, at, skip });
    };
    if (audio && changesSound(clip)) {
      for await (const part of readStretched(context, audio, clip, plays - start, Math.min(to, end) - start)) {
        const skip = Math.max(0, from - start - part.start);
        if (skip < part.buffer.duration) {
          play(part.buffer, start + part.start + skip, skip);
        }
      }
    } else {
      const offset = toSeconds(clip.offset) - start;
      const sound = await readSound(context, audio, plays + offset, Math.min(to, end) + offset);
      if (sound) {
        play(sound.buffer, plays);
      }
    }
    if (sources.length > 0) {
      const points = getLevelPoints(timeline, clip);
      const level = isPlainLevel(points) ? null : context.createGain();
      if (level) {
        level.connect(mix);
        followLevels(level.gain, points, toTicks(plays), (seconds) => seconds - from);
      }
      const volume = createClipVolume(context, level ?? mix, start - from, end - from);
      sources.forEach(({ source, at, skip }) => {
        source.connect(volume);
        source.start(at - from, skip);
      });
    }
  }
  return context.startRendering();
};

let savingAac: Promise<boolean> | null = null;

/** Some phones say they can make AAC, and then every export with sound fails. Only trying it tells. */
const savesAac = (): Promise<boolean> => {
  savingAac ??= (async () => {
    const output = new Output({ format: new Mp4OutputFormat(), target: new BufferTarget() });
    try {
      const source = new AudioBufferSource({ codec: 'aac', bitrate: AUDIO_BITRATE });
      output.addAudioTrack(source);
      await output.start();
      await source.add(new AudioBuffer({ length: SAMPLE_RATE / 10, numberOfChannels: 2, sampleRate: SAMPLE_RATE }));
      await output.finalize();
      return true;
    } catch {
      await output.cancel().catch(() => undefined);
      return false;
    }
  })();
  return savingAac;
};

/** Nearly every app plays AAC. Browsers that can't make it get an encoder, only when they need it. */
export const canSaveAac = async (): Promise<boolean> => {
  if ((await canEncodeAudio('aac')) && (await savesAac())) {
    return true;
  }
  try {
    const { registerAacEncoder } = await import('@mediabunny/aac-encoder');
    registerAacEncoder();
    return await canEncodeAudio('aac');
  } catch {
    return false;
  }
};

/** Makes the finished video from the original files. */
export const exportVideo = async ({ timeline, getMedia, settings, name, signal, onProgress }: ExportOptions): Promise<File> => {
  await clearExports();
  await checkColors();
  const length = getLength(timeline);
  const clips = getVideoClips(timeline);
  const rate = settings.frameRate === 'match' ? await findFrameRate(timeline, getMedia) : settings.frameRate;
  const frameLength = Math.round(TICKS_PER_SECOND / rate);
  const frameCount = Math.max(1, Math.round(length / frameLength));
  const canvas = document.createElement('canvas');
  Object.assign(canvas, getExportSize(timeline.shape, settings.resolution));
  const encoding: VideoEncodingConfig = { codec: 'avc', bitrate: getVideoBitrate(settings, rate), keyFrameInterval: 2 };
  const isLabelWrong = hasWrongLabel();
  let isNarrow = false;
  if (!isLabelWrong) {
    const endTest = lendToEncoder();
    isNarrow = await savesFullRange(canvas.width, canvas.height, encoding).finally(endTest);
  }
  const painter = createPainter(canvas, true, isNarrow);

  const { target, getFile } = await createDestination();
  const output = new Output({ format: new Mp4OutputFormat({ fastStart: 'reserve' }), target });
  const planes = (await savesMixedColors(encoding)) ? createPlaneWriter(canvas, encoding) : null;
  const pictures = new CanvasSource(canvas, { ...encoding, onEncodedPacket: isNarrow || isLabelWrong ? labelAsNarrow : undefined });
  const send = async () => {
    const [timestamp, duration] = [toSeconds(drawn * frameLength), toSeconds(frameLength)];
    await (planes ? planes.add(timestamp, duration) : addPicture(pictures, timestamp, duration));
  };
  output.addVideoTrack(planes?.source ?? pictures, { frameRate: rate, maximumPacketCount: frameCount + 10 });

  const hasSound = timeline.clips.some((clip) => getMedia(clip.mediaId)?.audio && isAudible(timeline, clip));
  // Stop has to work while the encoder is still downloading
  const stopped = new Promise<false>((resolve) => signal.addEventListener('abort', () => resolve(false), { once: true }));
  const codec = hasSound && !(await Promise.race([canSaveAac(), stopped])) ? 'opus' : 'aac';
  signal.throwIfAborted();
  const sounds = hasSound ? new AudioBufferSource({ codec, bitrate: AUDIO_BITRATE }) : null;
  if (sounds) {
    // The smallest packets hold 480 samples
    output.addAudioTrack(sounds, { maximumPacketCount: Math.ceil((toSeconds(length) * SAMPLE_RATE) / 480) + 100 });
  }

  const startedAt = performance.now();
  let lastProgressAt = 0;
  let drawn = 0;
  const report = () => {
    const now = performance.now();
    if (now - lastProgressAt < PROGRESS_EVERY_MS) {
      return;
    }
    lastProgressAt = now;
    const spent = (now - startedAt) / 1000;
    onProgress({ done: drawn / frameCount, secondsLeft: spent > 2 ? (spent / drawn) * (frameCount - drawn) : null });
  };

  const composer = new FrameComposer(timeline, painter, getMedia);
  const addPictures = async () => {
    await composer.prepare();
    const drawClip = async (clip: Clip, isLast: boolean) => {
      const { video, original, firstPicture = 0 } = getMedia(clip.mediaId) ?? {};
      const end = isLast ? frameCount : Math.min(frameCount, Math.round((clip.start + clip.duration) / frameLength));
      // The middle of each frame, so rounding never picks the one before
      const getTime = (frame: number) => toSeconds(getMediaTime(clip, clip.start + clamp((frame + 0.5) * frameLength - clip.start, 0, clip.duration - 1)));
      /** The pictures of the file that a frame shows, with how much each one counts, or null when that's always one. */
      const findMoments = (filmed: number): ((frame: number) => { time: number; weight: number }[]) | null => {
        if (!clip.ramp) {
          const uneven = getUneven(filmed, getSpeed(clip), rate);
          return uneven === null ? null : (frame) => getMixture(getTime(frame), filmed, uneven);
        }
        const getCount = (speed: number) => (filmed * speed) / rate;
        return getCount(getTopSpeed(clip)) <= LEAST_MIXED
          ? null
          : (frame) => {
              const count = getCount(getSpeedAt(clip, clamp((frame + 0.5) * frameLength, clip.start, clip.start + clip.duration - 1)));
              return count > LEAST_MIXED ? getMixture(getTime(frame), filmed, Math.min(count, MOST_MIXED)) : [{ time: getTime(frame), weight: 1 }];
            };
      };
      const getTimes = function* () {
        for (let frame = drawn; frame < end; frame += 1) {
          yield Math.max(firstPicture, getTime(frame));
        }
      };
      /** Some cameras store a later picture before the first ones, and those can only be read from the beginning. */
      const readEarly = async function* (track: InputVideoTrack) {
        const reader = new ForwardReader(readTrack(track, 0));
        try {
          for (let frame = drawn; frame < end && getTime(frame) < firstPicture; frame += 1) {
            const sample = await reader.read(getTime(frame));
            yield sample && 'clone' in sample ? sample.clone() : null;
          }
        } finally {
          reader.close();
        }
      };
      const add = async (sample: Picture | PictureCopy | null) => {
        signal.throwIfAborted();
        const time = Math.min(length - 1, (drawn + 0.5) * frameLength);
        if (needsScene(timeline, clip, time, getMedia(clip.mediaId))) {
          await composer.draw(clip, time, sample);
        } else if (sample && 'texture' in sample) {
          painter.paintCopy(sample, clip.fit);
          painter.release(sample);
        } else if (sample) {
          painter.paint(sample, clip.fit);
        }
        if (sample && 'close' in sample) {
          sample.close();
        }
        await send();
        drawn += 1;
        report();
      };
      if (clip.isReversed && video && drawn < end) {
        const filmed = original ? 0 : await findFileRate(getMedia(clip.mediaId));
        const getMoments = original ? null : findMoments(filmed);
        const frames = range(drawn, end).map((frame) =>
          (getMoments?.(frame) ?? [{ time: getTime(frame), weight: 1 }]).map(({ time, weight }) => ({ time: Math.max(firstPicture, time), weight })),
        );
        const size = await getTrackSize(video);
        const readMoments = (times: number[]): AsyncGenerator<Picture | null, void, unknown> =>
          original
            ? readUnreadable(original, canvas, composer.getClosest(clip), { from: times[0], moments: Float64Array.from(times) })
            : readPictures(size, () => new VideoSampleSink(video).samplesAtTimestamps(times));
        for await (const picture of readBackward(frames, readMoments, painter, composer.getClosest(clip))) {
          await add(picture);
        }
      } else if (original && drawn < end) {
        const moments = Float64Array.from(getTimes());
        for await (const picture of readUnreadable(original, canvas, composer.getClosest(clip), { from: moments[0], moments })) {
          await add(picture);
        }
      } else if (video) {
        if (drawn < end && getTime(drawn) < firstPicture) {
          for await (const sample of readPictures(await getTrackSize(video), () => readEarly(video))) {
            await add(sample);
          }
        }
        const filmed = await findFileRate(getMedia(clip.mediaId));
        const getMoments = clip.isFrozen ? null : findMoments(filmed);
        if (getMoments === null) {
          for await (const sample of readPictures(await getTrackSize(video), () => new VideoSampleSink(video).samplesAtTimestamps(getTimes()))) {
            await add(sample);
          }
        } else {
          // Leaving out pictures unevenly makes every move stutter, so the ones in between count too
          const mixtures = range(drawn, end).map(getMoments);
          const times = mixtures.flat().map(({ time }) => Math.max(firstPicture, time));
          let mixture = 0;
          let parts: { copy: PictureCopy; weight: number }[] = [];
          let read = 0;
          for await (const sample of readPictures(await getTrackSize(video), () => new VideoSampleSink(video).samplesAtTimestamps(times))) {
            signal.throwIfAborted();
            const { weight } = mixtures[mixture][read];
            if (sample) {
              parts.push({ copy: painter.copy(sample, undefined, false, composer.getClosest(clip)), weight });
              sample.close();
            }
            read += 1;
            if (read === mixtures[mixture].length) {
              await add(painter.mix(parts));
              parts = [];
              read = 0;
              mixture += 1;
            }
          }
        }
      }
      // A clip that ends early keeps its last picture, so what comes after stays in time
      while (drawn < end) {
        await add(null);
      }
    };
    painter.clear();
    for (const clip of clips) {
      await drawClip(clip, clip === clips[clips.length - 1]);
    }
    while (drawn < frameCount) {
      signal.throwIfAborted();
      const time = Math.min(length - 1, (drawn + 0.5) * frameLength);
      if (needsScene(timeline, undefined, time, undefined)) {
        await composer.draw(undefined, time, null);
      }
      await send();
      drawn += 1;
      report();
    }
    (planes?.source ?? pictures).close();
  };

  const addSounds = async () => {
    if (!sounds) {
      return;
    }
    const seconds = toSeconds(length);
    for (let from = 0; from < seconds; from += PART_SECONDS) {
      signal.throwIfAborted();
      await sounds.add(await mixPart(timeline, getMedia, from, Math.min(seconds, from + PART_SECONDS)));
    }
    sounds.close();
  };

  const endLoan = lendToEncoder();
  try {
    await output.start();
    await Promise.all([addPictures(), addSounds()]);
    signal.throwIfAborted();
    await output.finalize();
    // Reading clips this device can't read is much slower, which says nothing about other videos
    if (!clips.some(({ mediaId }) => getMedia(mediaId)?.original)) {
      saveSpeed(settings.resolution, frameCount / ((performance.now() - startedAt) / 1000));
    }
    onProgress({ done: 1, secondsLeft: 0 });
    return await getFile(name);
  } catch (error) {
    await output.cancel().catch(() => undefined);
    await clearExports();
    throw error;
  } finally {
    endLoan();
    composer.dispose();
    painter.dispose();
    closeSoftDecoder();
  }
};
