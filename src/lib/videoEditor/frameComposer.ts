import { uniq } from 'lodash-es';
import { VideoSampleSink, type InputVideoTrack } from 'mediabunny';
import { getCaptionStyle } from './captions';
import { getViewZoom } from './framing';
import { getLight } from './levels';
import { loadLuts } from './luts';
import type { OpenMedia } from './media';
import type { Painter, Picture, PictureCopy } from './painter';
import { buildScene, fromCopy, getDissolve, getLayersAt, getZoom, SceneArt } from './scene';
import { readSoftPictures, type ReadOptions, type SoftPicture } from './softDecoder';
import { getSteadyZoom } from './steady';
import { getMediaTime } from './timeline';
import { loadFont, loadTitleFonts } from './titles';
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

/** Draws the frames of the finished video that are more than one picture, all from the originals. */
export class FrameComposer {
  private readonly art: SceneArt;
  private readonly readers = new Map<string, ForwardReader>();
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
    if (this.timeline.captions) {
      await loadFont(getCaptionStyle(this.timeline.captions.style).font).catch(() => undefined);
    }
    await Promise.all(uniq(this.timeline.clips.flatMap(({ text }) => (text ? [text.design] : []))).map(loadTitleFonts));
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
    const copies = new Map<string, PictureCopy>();
    for (const [id, item] of wanted) {
      const picture = await this.read(id, item, time);
      if (picture) {
        copies.set(id, this.painter.copy(picture, undefined, false, Math.max(1, item.place?.size ?? 1) * getZoom(item, time) * this.getCrop(item) * this.getView(item)));
      }
    }
    const photo = clip && this.art.getPhoto(this.getMedia(clip.mediaId));
    const getCopy = (id: string) => {
      const copy = copies.get(id);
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
    return Math.max(1, clip.zoom?.from ?? 1, clip.zoom?.to ?? 1) * Math.max(1, clip.place?.size ?? 1) * this.getCrop(clip) * this.getView(clip);
  }

  private getView({ view }: Clip): number {
    const { width, height } = this.painter.getSize();
    return getViewZoom(view, width / height);
  }

  /** Steady pictures are a little closer, so they need more pixels. */
  private getCrop({ mediaId, steady }: Clip): number {
    return getSteadyZoom(this.getMedia(mediaId)?.motion, steady);
  }

  dispose(): void {
    this.readers.forEach((reader) => reader.close());
    this.readers.clear();
    this.releaseMain();
    this.art.dispose();
  }

  private releaseMain(): void {
    if (this.main) {
      this.painter.release(this.main);
    }
    this.main = null;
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
