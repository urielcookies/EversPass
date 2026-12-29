import { VideoSampleSink, type InputVideoTrack, type VideoSample } from 'mediabunny';
import { sortedIndex } from 'lodash-es';
import { CAPTION_FILES } from './captionFiles';
import { isAppleTouch } from './limits';
import { getTrackSize, type OpenMedia } from './media';
import { readPictures } from './opening';
import { createPainter, type Painter } from './painter';
import { getEnd, getMediaTime, getVideoClipAt, getVideoClips } from './timeline';
import { toSeconds, toTicks, type Clip, type Cutout, type Timeline } from './types';

/** A place in a picture, from 0 to 1. */
export interface Point {
  x: number;
  y: number;
}

export type BehindRequest =
  | { is: 'load'; engine: string; files: string }
  | { is: 'see'; picture: ImageBitmap; isFlat: boolean }
  | { is: 'choose'; taps: Point[] }
  /** Follows from the tapped picture again, for the other direction. */
  | { is: 'go back' }
  | { is: 'follow'; pictures: ImageBitmap[] };
export type BehindAnswer = { is: 'loading'; done: number } | { is: 'done'; masks: Uint8Array[] } | { is: 'failed'; reason: string };

/** The model, kept in our own storage like the one for captions. A new version gets a new folder. */
const FILES = import.meta.env.DEV ? 'http://localhost:8136/follow/v1/' : 'https://pub-b4845214aa02440a99ce1de68ac3c904.r2.dev/follow/v1/';
/** The longest side of a cutout. Larger ones take more room, and their edges aren't better. */
const LONGEST_SIDE = 1280;
/** In seconds. Pictures closer together than this get their outline from the ones around them. */
const LOOK_EVERY = 0.062;
/** More pictures a second than this only take longer. */
const CLOSEST = 1 / 61;
/** Going backwards reads a short piece at a time, because phones can't keep many pictures. */
const PIECE = 0.35;
/** Less than this part of the picture is only a mistake, or something that is hidden. */
const LEAST_SEEN = 0.0002;
/** How far from the closest picture an outline still fits, in seconds. */
const SLACK = 0.1;

let checking: Promise<boolean> | null = null;

/** Whether this device can find people in a video, and the files for it are there. */
export const canPutBehind = (): Promise<boolean> => {
  checking ??= (async () => {
    const { gpu } = navigator as Navigator & { gpu?: { requestAdapter: () => Promise<unknown> } };
    // iPhones and iPads close pages that use a lot of the graphics chip's memory
    if (isAppleTouch || !(await gpu?.requestAdapter())) {
      return false;
    }
    return fetch(`${FILES}LICENSES.txt`, { method: 'HEAD' }).then(
      ({ ok }) => ok,
      async () => (await (await caches.open('transformers-cache')).match(`${FILES}extra.json`)) !== undefined,
    );
  })().catch(() => false);
  return checking;
};

/** What the video that's open has. They are kept here, because every frame needs them right away. */
const cutouts = new Map<string, Cutout>();
/** The one someone is choosing right now. It lights up. */
export const DRAFT_ID = 'draft';

export const holdCutouts = (all: Cutout[]): void => {
  cutouts.clear();
  all.forEach((cutout) => cutouts.set(cutout.id, cutout));
};
export const holdCutout = (cutout: Cutout): void => void cutouts.set(cutout.id, cutout);
export const forgetDraft = (): void => void cutouts.delete(DRAFT_ID);
export const hasDraft = (): boolean => cutouts.has(DRAFT_ID);

/** Every cutout that a video still uses. */
export const getUsedCutouts = ({ clips }: Timeline): Set<string> => new Set(clips.flatMap(({ behind = [], steps = [] }) => [...behind, ...steps.flatMap(({ only }) => only?.cutouts ?? [])]));

/** Goes through the packed numbers of one picture, and says how often each one comes in a row. */
export const readRuns = (masks: Uint8Array, start: number, end: number, onRun: (value: number, length: number) => void): void => {
  let from = start;
  while (from < end) {
    const value = masks[from];
    from += 1;
    if (value !== 0 && value !== 255) {
      onRun(value, 1);
      continue;
    }
    let count = 0;
    let bits = 0;
    let part = 128;
    while (part > 127 && from < end) {
      part = masks[from];
      count += (part & 127) * 2 ** bits;
      bits += 7;
      from += 1;
    }
    onRun(value, count);
  }
};

/** One picture of a cutout. */
export interface Mask {
  cutout: Cutout;
  index: number;
}

/** The outline that belongs in front of a title at a moment of a file, or null when nothing was followed there. */
export const findMask = ({ behind = [] }: Pick<Clip, 'behind'>, mediaId: string, seconds: number): Mask | null => {
  for (const id of behind) {
    const cutout = cutouts.get(id);
    if (cutout?.mediaId !== mediaId) {
      continue;
    }
    const { times } = cutout;
    if (times.length === 0) {
      return { cutout, index: 0 };
    }
    if (seconds >= times[0] - SLACK && seconds <= times[times.length - 1] + SLACK) {
      const next = Math.min(times.length - 1, sortedIndex(times, seconds));
      return { cutout, index: next > 0 && seconds - times[next - 1] < times[next] - seconds ? next - 1 : next };
    }
  }
  return null;
};

/** The middle of a cutout in one picture, or null when it can't be seen there. */
export const getMaskCenter = ({ cutout: { masks, starts, width, height }, index }: Mask): Point | null => {
  let [count, across, down, at] = [0, 0, 0, 0];
  readRuns(masks, starts[index], starts[index + 1] ?? masks.length, (value, length) => {
    let left = value === 255 ? length : 0;
    let from = at;
    at += length;
    while (left > 0) {
      const x = from % width;
      const here = Math.min(left, width - x);
      count += here;
      across += here * (x + here / 2);
      down += here * (Math.floor(from / width) + 0.5);
      from += here;
      left -= here;
    }
  });
  return count < width * height * LEAST_SEEN ? null : { x: across / count / width, y: down / count / height };
};

/** Whether a part of a clip was followed from its start to its end. */
export const isFollowedThroughout = (ids: string[], timeline: Timeline, clip: Clip): boolean => isBehindThroughout(timeline, { ...clip, behind: ids });

/** How often it's checked whether a title is behind something, in ticks. */
const CHECK_EVERY = toTicks(0.2);

/** Whether a title is behind something for as long as it shows. Moving it or making it longer can end that. */
export const isBehindThroughout = (timeline: Timeline, title: Clip): boolean => {
  for (let time = title.start; time < getEnd(title); time += CHECK_EVERY) {
    const clip = getVideoClipAt(timeline, time);
    if (clip && !findMask(title, clip.mediaId, toSeconds(getMediaTime(clip, time)))) {
      return false;
    }
  }
  return true;
};

/** The part of a clip's file that shows under a title, in seconds. */
export const getPartUnder = (timeline: Timeline, title: Clip, clip: Clip): { from: number; to: number } => {
  const clips = getVideoClips(timeline);
  const after = clips[clips.findIndex(({ id }) => id === clip.id) + 1];
  const from = Math.max(title.start, clip.start);
  const end = Math.min(getEnd(title), getEnd(clip));
  const ends = [from, end - 1].map((time) => toSeconds(getMediaTime(clip, time)));
  // It goes on a little while the next clip blends in
  const tail = after?.dissolve && getEnd(title) >= getEnd(clip) && !clip.isFrozen ? toSeconds(after.dissolve) : 0;
  return { from: Math.max(0, Math.min(...ends) - (clip.isReversed ? tail : 0)), to: Math.max(...ends) + (clip.isReversed ? 0 : tail) };
};

/** A new cutout takes the place of the ones for the same moments. */
export const putBehind = ({ behind = [] }: Pick<Clip, 'behind'>, { id, mediaId, times }: Cutout): string[] => {
  const isReplaced = (old: Cutout | undefined) =>
    old === undefined || (old.mediaId === mediaId && (times.length === 0 || old.times.length === 0 || (old.times[0] <= times[times.length - 1] && old.times[old.times.length - 1] >= times[0])));
  return [...behind.filter((known) => !isReplaced(cutouts.get(known))), id];
};

interface SeenPicture {
  bitmap: ImageBitmap;
  time: number;
}

interface FollowOptions {
  from: number;
  to: number;
  signal: AbortSignal;
  /** From 0 to 1. */
  onProgress: (done: number) => void;
}

/** Finds what someone tapped, and follows it through a clip. Everything stays on this device. */
export class Follower {
  private readonly worker = new Worker(new URL('./behind.worker.ts', import.meta.url), { type: 'module' });
  private readonly waiting = new Map<number, { resolve: (masks: Uint8Array[]) => void; reject: (reason: unknown) => void }>();
  private lastId = 0;
  private painter: { width: number; height: number; canvas: OffscreenCanvas; painter: Painter } | null = null;
  private seen: { media: OpenMedia; mediaId: string; time: number; width: number; height: number } | null = null;
  private chosen: { mask: Uint8Array; taps: Point[] } | null = null;
  private isClosed = false;
  private looks = 0;

  constructor(private readonly onLoading: (done: number) => void) {
    this.worker.onmessage = ({ data }: MessageEvent<{ id: number } & BehindAnswer>) => {
      if (data.is === 'loading') {
        this.onLoading(data.done);
        return;
      }
      const asked = this.waiting.get(data.id);
      this.waiting.delete(data.id);
      if (data.is === 'failed') {
        asked?.reject(new Error(data.reason));
      } else {
        asked?.resolve(data.masks);
      }
    };
    this.worker.onerror = ({ message }) => this.stopAll(new Error(message || 'The worker that follows stopped.'));
  }

  load(): Promise<unknown> {
    return this.ask({ is: 'load', engine: CAPTION_FILES, files: FILES });
  }

  /** Looks at the picture that someone will tap on. */
  async see(media: OpenMedia, mediaId: string, seconds: number): Promise<void> {
    this.seen = null;
    this.chosen = null;
    this.looks += 1;
    const look = this.looks;
    const picture = await this.readOne(media, seconds);
    if (look !== this.looks) {
      picture?.bitmap.close();
      throw new DOMException('Another picture is wanted now.', 'AbortError');
    }
    if (!picture) {
      throw new Error('There is no picture at this moment.');
    }
    const { width, height } = picture.bitmap;
    await this.ask({ is: 'see', picture: picture.bitmap, isFlat: Boolean(media.log) }, [picture.bitmap]);
    if (look !== this.looks) {
      throw new DOMException('Another picture is wanted now.', 'AbortError');
    }
    this.seen = { media, mediaId, time: picture.time, width, height };
  }

  /** What was tapped, as a cutout of only that picture. */
  async choose(taps: Point[]): Promise<Cutout> {
    const [mask] = await this.ask({ is: 'choose', taps });
    if (!this.seen) {
      throw new DOMException('Another picture is there now.', 'AbortError');
    }
    this.chosen = { mask, taps };
    const { mediaId, width, height } = this.seen;
    return { id: DRAFT_ID, mediaId, width, height, times: [], starts: [0], masks: mask };
  }

  /** The same thing in every picture of a part. */
  async follow(id: string, { from, to, signal, onProgress }: FollowOptions): Promise<Cutout> {
    if (!this.seen || !this.chosen) {
      throw new Error('Nothing was tapped yet.');
    }
    const { media, mediaId, time, width, height } = this.seen;
    const found = [{ time, mask: this.chosen.mask }];
    const { video } = media;
    if (video && !media.picture) {
      const length = Math.max(0.01, to - from);
      for (const isForward of [true, false]) {
        const pictures = isForward ? this.readOn(video, time, to) : this.readBack(video, from, time);
        found.push(...(await this.followOneWay(pictures, time, signal, (away) => onProgress(Math.min(1, ((isForward ? 0 : to - time) + away) / length)))));
      }
    }
    found.sort((one, other) => one.time - other.time);
    const starts: number[] = [];
    const masks = new Uint8Array(found.reduce((sum, { mask }) => sum + mask.length, 0));
    found.reduce((at, { mask }) => {
      starts.push(at);
      masks.set(mask, at);
      return at + mask.length;
    }, 0);
    return { id, mediaId, width, height, times: media.picture ? [] : found.map((item) => item.time), starts, masks };
  }

  close(): void {
    this.isClosed = true;
    this.worker.terminate();
    this.stopAll(new DOMException('It was closed.', 'AbortError'));
    this.painter?.painter.dispose();
    this.painter = null;
  }

  private async followOneWay(
    pictures: AsyncGenerator<SeenPicture, void, unknown>,
    start: number,
    signal: AbortSignal,
    onAway: (seconds: number) => void,
  ): Promise<{ time: number; mask: Uint8Array }[]> {
    await this.ask({ is: 'go back' });
    const found: { time: number; mask: Uint8Array }[] = [];
    let group: SeenPicture[] = [];
    let lastLook = start;
    let lastTime = start;
    // The next pictures are read while the last ones are looked at
    let looking: Promise<void> = Promise.resolve();
    const send = () => {
      const sent = group;
      group = [];
      const bitmaps = sent.map(({ bitmap }) => bitmap);
      looking = this.ask({ is: 'follow', pictures: bitmaps }, bitmaps).then((masks) => {
        masks.forEach((mask, index) => found.push({ time: sent[index].time, mask }));
        onAway(Math.abs(sent[sent.length - 1].time - start));
      });
      looking.catch(() => undefined);
    };
    try {
      for await (const picture of pictures) {
        if (signal.aborted || Math.abs(picture.time - lastTime) < CLOSEST) {
          picture.bitmap.close();
          signal.throwIfAborted();
          continue;
        }
        lastTime = picture.time;
        group.push(picture);
        if (Math.abs(picture.time - lastLook) >= LOOK_EVERY) {
          lastLook = picture.time;
          await looking;
          signal.throwIfAborted();
          send();
        }
      }
      await looking;
      if (group.length > 0) {
        send();
        await looking;
      }
      signal.throwIfAborted();
      return found;
    } finally {
      group.forEach(({ bitmap }) => bitmap.close());
    }
  }

  private async *readOn(video: InputVideoTrack, after: number, to: number): AsyncGenerator<SeenPicture, void, unknown> {
    for await (const sample of readPictures(await getTrackSize(video), () => new VideoSampleSink(video).samples(after, to + 0.001))) {
      if (sample.timestamp > after) {
        yield await this.take(video, sample);
      } else {
        sample.close();
      }
    }
  }

  private async *readBack(video: InputVideoTrack, from: number, before: number): AsyncGenerator<SeenPicture, void, unknown> {
    let end = before;
    while (end > from) {
      const start = Math.max(from, end - PIECE);
      const piece: SeenPicture[] = [];
      try {
        for await (const sample of readPictures(await getTrackSize(video), () => new VideoSampleSink(video).samples(start, end))) {
          if (sample.timestamp < end) {
            piece.push(await this.take(video, sample));
          } else {
            sample.close();
          }
        }
        while (piece.length > 0) {
          const picture = piece.pop()!;
          end = Math.min(end, picture.time);
          yield picture;
        }
      } finally {
        piece.forEach(({ bitmap }) => bitmap.close());
      }
      // The first picture of a piece can begin before it, and nothing may be read twice
      end = Math.min(end, start);
    }
  }

  private async readOne(media: OpenMedia, seconds: number): Promise<SeenPicture | null> {
    if (media.picture) {
      const { width, height } = media.picture;
      const size = getSize(width, height);
      return { bitmap: await createImageBitmap(media.picture, { resizeWidth: size.width, resizeHeight: size.height, resizeQuality: 'high' }), time: 0 };
    }
    const { video, firstPicture } = media;
    if (!video) {
      return null;
    }
    for await (const sample of readPictures(await getTrackSize(video), () => new VideoSampleSink(video).samplesAtTimestamps([Math.max(firstPicture, seconds)]))) {
      return sample && (await this.take(video, sample));
    }
    return null;
  }

  /** The painter knows the colors of every camera, so the pictures are the same as in the preview. */
  private async take(video: InputVideoTrack, sample: VideoSample): Promise<SeenPicture> {
    try {
      const { width, height } = getSize(await video.getDisplayWidth(), await video.getDisplayHeight());
      if (this.isClosed) {
        throw new DOMException('It was closed.', 'AbortError');
      }
      if (this.painter?.width !== width || this.painter.height !== height) {
        this.painter?.painter.dispose();
        const canvas = new OffscreenCanvas(width, height);
        this.painter = { width, height, canvas, painter: createPainter(canvas, true) };
      }
      this.painter.painter.paint(sample, 'fill');
      return { bitmap: this.painter.canvas.transferToImageBitmap(), time: sample.timestamp };
    } finally {
      sample.close();
    }
  }

  private ask(request: BehindRequest, transfer: Transferable[] = []): Promise<Uint8Array[]> {
    return new Promise((resolve, reject) => {
      if (this.isClosed) {
        reject(new DOMException('It was closed.', 'AbortError'));
        return;
      }
      this.lastId += 1;
      this.waiting.set(this.lastId, { resolve, reject });
      this.worker.postMessage({ id: this.lastId, ...request }, transfer);
    });
  }

  private stopAll(reason: unknown): void {
    this.waiting.forEach(({ reject }) => reject(reason));
    this.waiting.clear();
  }
}

const getSize = (width: number, height: number): { width: number; height: number } => {
  const scale = Math.min(1, LONGEST_SIDE / Math.max(width, height));
  return { width: Math.round(width * scale), height: Math.round(height * scale) };
};
