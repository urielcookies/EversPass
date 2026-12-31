import { clamp, compact, findLast, uniq } from 'lodash-es';
import { VideoSampleSink, type InputVideoTrack } from 'mediabunny';
import { getLookOf, getStyleOf } from './captions';
import { loadFont, loadOwnFonts } from './fonts';
import { findFileRate } from './frameRates';
import { getViewZoom } from './framing';
import { getLargestPlace, getPlaceAt, getViews } from './moves';
import { getLight } from './levels';
import { loadLuts } from './luts';
import type { OpenMedia } from './media';
import type { Painter, Picture, PictureCopy } from './painter';
import { buildScene, fromCopy, getDissolve, getLayersAt, getZoom, SceneArt } from './scene';
import { readSoftPictures, type ReadOptions, type SoftPicture } from './softDecoder';
import { getSteadyZoom } from './steady';
import { getMediaTime } from './timeline';
import { loadTitleFonts } from './titles';
import { toSeconds, type Clip, type Timeline } from './types';

/** The clip before, under a dissolve. */
const TAIL = 'tail';

/** The original pictures of a clip this device can't read, only as large as they will be drawn. */
export const readUnreadable = async function* (
  { file, track }: NonNullable<OpenMedia['original']>,
  { width, height }: { width: number; height: number },
  zoom: number,
  options: Omit<ReadOptions, 'shrink'>,
): AsyncGenerator<SoftPicture, void, unknown> {
  const [filmedWidth, filmedHeight, rotation] = await Promise.all([track.getDisplayWidth(), track.getDisplayHeight(), track.getRotation()]);
  const shrink = Math.max(1, Math.floor(Math.min(filmedWidth / width, filmedHeight / height) / zoom));
  yield* readSoftPictures(file, rotation, { ...options, shrink });
};

export const readTrack = (track: InputVideoTrack, from: number): AsyncGenerator<Picture, void, unknown> => new VideoSampleSink(track).samples(from);

/** Reads one video forward, picture by picture, and only as far as it's needed. */
export class ForwardReader {
  private current: Picture | null = null;
  private next: Picture | null = null;
  private isDone = false;

  constructor(private readonly samples: AsyncGenerator<Picture, void, unknown>) {}

  /** The picture that shows at a time, in seconds. It stays open until the next one. */
  async read(time: number): Promise<Picture | null> {
    for (;;) {
      if (!this.next && !this.isDone) {
        const { value, done } = await this.samples.next();
        this.next = value ?? null;
        this.isDone = done === true;
      }
      if (!this.next || (this.current && this.next.timestamp > time)) {
        return this.current;
      }
      this.current?.close();
      this.current = this.next;
      this.next = null;
    }
  }

  close(): void {
    this.current?.close();
    this.next?.close();
    this.current = null;
    this.next = null;
    void this.samples.return().catch(() => undefined);
  }
}

/** How much of the graphics chip's memory pictures can take while they wait to be shown the other way around. */
const getBackwardBytes = (): number => (((navigator as { deviceMemory?: number }).deviceMemory ?? 4) >= 8 ? 400 : 160) * 2 ** 20;
const [LEAST_BACKWARD, MOST_BACKWARD] = [4, 24];

/** Videos can only be read forward, so this many pictures are read at once and shown from the last to the first. */
const countBackward = (painter: Painter, zoom: number): number => {
  const { width, height } = painter.getSize();
  return clamp(Math.floor(getBackwardBytes() / (width * height * zoom ** 2 * 4)), LEAST_BACKWARD, MOST_BACKWARD);
};

/** Pictures for the frames of a clip that plays backwards, in the order they show. Each frame can be a mixture. Whoever gets one has to release it. */
export const readBackward = async function* (
  frames: { time: number; weight: number }[][],
  read: (times: number[]) => AsyncGenerator<Picture | null, void, unknown>,
  painter: Painter,
  zoom: number,
): AsyncGenerator<PictureCopy | null, void, unknown> {
  const longest = Math.max(1, ...frames.map(({ length }) => length));
  const most = Math.max(1, Math.floor(countBackward(painter, zoom) / longest));
  for (let from = 0; from < frames.length; from += most) {
    const forward = frames.slice(from, from + most).reverse();
    const done: (PictureCopy | null)[] = [];
    let parts: { copy: PictureCopy; weight: number }[] = [];
    let count = 0;
    for await (const picture of read(forward.flat().map(({ time }) => time))) {
      const frame = forward[done.length];
      if (picture) {
        parts.push({ copy: painter.copy(picture, undefined, false, zoom), weight: frame[count].weight });
        picture.close();
      }
      count += 1;
      if (count === frame.length) {
        done.push(parts.length > 0 ? painter.mix(parts) : null);
        parts = [];
        count = 0;
      }
    }
    // At its end, a file can have fewer pictures than it should
    while (done.length < forward.length) {
      done.push(null);
    }
    for (const picture of done.reverse()) {
      yield picture;
    }
  }
};

/** Reads one video backward, for whatever is drawn next to the main one. It keeps its pictures, so nobody else releases them. */
class BackwardReader {
  private copies: PictureCopy[] = [];
  private from = Infinity;
  private to = -Infinity;

  constructor(
    private readonly open: (from: number) => AsyncGenerator<Picture, void, unknown>,
    private readonly painter: Painter,
    private readonly zoom: number,
    /** Pictures in a second. */
    private readonly rate: number,
  ) {}

  /** The picture that shows at a time, in seconds. */
  async read(time: number): Promise<PictureCopy | null> {
    if (time < this.from || time > this.to) {
      await this.load(time);
    }
    return findLast(this.copies, ({ timestamp }) => timestamp <= time + 1e-6) ?? this.copies[0] ?? null;
  }

  close(): void {
    this.copies.forEach((copy) => this.painter.release(copy));
    this.copies = [];
  }

  private async load(time: number): Promise<void> {
    this.close();
    this.from = Math.max(0, time - (countBackward(this.painter, this.zoom) - 2) / this.rate);
    this.to = time;
    for await (const picture of this.open(this.from)) {
      const isLater = picture.timestamp > time + 1e-6;
      if (!isLater || this.copies.length === 0) {
        this.copies.push(this.painter.copy(picture, undefined, false, this.zoom));
      }
      picture.close();
      if (isLater) {
        break;
      }
    }
  }
}

/** Draws the frames of the finished video that are more than one picture, all from the originals. */
export class FrameComposer {
  private readonly art: SceneArt;
  private readonly readers = new Map<string, ForwardReader>();
  private readonly backward = new Map<string, BackwardReader>();
  private main: PictureCopy | null = null;
  private mainId: string | null = null;

  constructor(
    private readonly timeline: Timeline,
    private readonly painter: Painter,
    private readonly getMedia: (id: string) => OpenMedia | undefined,
  ) {
    this.art = new SceneArt(painter);
  }

  /** The letters have to be there before the first title is drawn. */
  async prepare(): Promise<void> {
    await loadLuts();
    const { captions } = this.timeline;
    if (captions) {
      await loadOwnFonts();
      const looks = Object.values(captions.words).flatMap((words) => words.flatMap(({ look }) => (look ? [getLookOf(captions, look)] : [])));
      const fonts = uniq([captions, ...looks].map((look) => getStyleOf(look).font));
      await Promise.all(fonts.map((font) => loadFont(font).catch(() => undefined)));
    }
    await Promise.all(compact(this.timeline.clips.map(({ text }) => text)).map(loadTitleFonts));
  }

  /** The sample is the main video's picture, or null to keep the last one. */
  async draw(clip: Clip | undefined, time: number, sample: Picture | PictureCopy | null): Promise<void> {
    if (sample || this.mainId !== clip?.id) {
      this.releaseMain();
      this.mainId = clip?.id ?? null;
      this.main = sample && 'texture' in sample ? sample : sample && clip ? this.painter.copy(sample, undefined, false, this.getClosest(clip)) : null;
    }
    const layers = getLayersAt(this.timeline, time).filter(({ text }) => !text);
    const dissolve = clip && getDissolve(this.timeline, clip);
    const isBlending = clip !== undefined && dissolve !== null && dissolve !== undefined && time < clip.start + dissolve.duration;
    const wanted = new Map(layers.map((layer) => [layer.id, layer]));
    if (isBlending) {
      // Named after its clip, because nothing closes the last one when plain frames came in between
      wanted.set(TAIL + dissolve.before.id, dissolve.before);
    }
    this.readers.forEach((reader, id) => {
      if (!wanted.has(id)) {
        reader.close();
        this.readers.delete(id);
      }
    });
    this.backward.forEach((reader, id) => {
      if (!wanted.has(id)) {
        reader.close();
        this.backward.delete(id);
      }
    });
    const copies = new Map<string, PictureCopy>();
    const kept = new Map<string, PictureCopy>();
    for (const [id, item] of wanted) {
      if (item.isReversed) {
        const picture = await this.readBack(id, item, time);
        if (picture) {
          kept.set(id, picture);
        }
        continue;
      }
      const picture = await this.read(id, item, time);
      if (picture) {
        copies.set(id, this.painter.copy(picture, undefined, false, Math.max(1, getPlaceAt(item, time)?.size ?? 1) * getZoom(item, time) * this.getCrop(item) * this.getView(item)));
      }
    }
    const photo = clip && this.art.getPhoto(this.getMedia(clip.mediaId));
    const getCopy = (id: string) => {
      const copy = copies.get(id) ?? kept.get(id);
      return copy ? fromCopy(copy) : null;
    };
    const items = buildScene(
      this.timeline,
      clip,
      time,
      {
        main: photo ?? (this.main && fromCopy(this.main)),
        tail: isBlending ? (this.art.getPhoto(this.getMedia(dissolve.before.mediaId)) ?? getCopy(TAIL + dissolve.before.id)) : null,
        getMedia: this.getMedia,
        getLayer: ({ id, mediaId }) => this.art.getPhoto(this.getMedia(mediaId)) ?? getCopy(id),
      },
      this.art,
    );
    this.painter.compose(items, getLight(this.timeline, time), time / 10_000);
    copies.forEach((copy) => this.painter.release(copy));
  }

  /** How much closer than usual a clip ever gets, since its pictures need more pixels then. */
  getClosest(clip: Clip): number {
    return Math.max(1, clip.zoom?.from ?? 1, clip.zoom?.to ?? 1) * Math.max(1, getLargestPlace(clip)) * this.getCrop(clip) * this.getView(clip);
  }

  private getView(clip: Clip): number {
    const { width, height } = this.painter.getSize();
    return (clip.keep?.zoom ?? 1) * Math.max(...getViews(clip).map((view) => getViewZoom(view, width / height)));
  }

  /** Steady pictures are a little closer, so they need more pixels. */
  private getCrop({ mediaId, steady }: Clip): number {
    return getSteadyZoom(this.getMedia(mediaId)?.motion, steady);
  }

  dispose(): void {
    this.readers.forEach((reader) => reader.close());
    this.readers.clear();
    this.backward.forEach((reader) => reader.close());
    this.backward.clear();
    this.releaseMain();
    this.art.dispose();
  }

  private releaseMain(): void {
    if (this.main) {
      this.painter.release(this.main);
    }
    this.main = null;
  }

  private async readBack(id: string, clip: Clip, time: number): Promise<PictureCopy | null> {
    const media = this.getMedia(clip.mediaId);
    const { video, original } = media ?? {};
    if (!video) {
      return null;
    }
    const zoom = this.getClosest(clip);
    const reader =
      this.backward.get(id) ??
      new BackwardReader((from) => (original ? readUnreadable(original, this.painter.getSize(), zoom, { from }) : readTrack(video, from)), this.painter, zoom, await findFileRate(media));
    this.backward.set(id, reader);
    return reader.read(toSeconds(getMediaTime(clip, time)));
  }

  private async read(id: string, clip: Clip, time: number): Promise<Picture | null> {
    const { video, original } = this.getMedia(clip.mediaId) ?? {};
    if (!video) {
      return null;
    }
    const seconds = toSeconds(getMediaTime(clip, time));
    const reader =
      this.readers.get(id) ?? new ForwardReader(original ? readUnreadable(original, this.painter.getSize(), this.getClosest(clip), { from: seconds }) : readTrack(video, seconds));
    this.readers.set(id, reader);
    return reader.read(seconds);
  }
}
