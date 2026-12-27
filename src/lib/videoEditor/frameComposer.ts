import { uniq } from 'lodash-es';
import { VideoSampleSink, type InputVideoTrack, type VideoSample } from 'mediabunny';
import { getCaptionStyle } from './captions';
import { getLight } from './levels';
import { loadLuts } from './luts';
import type { OpenMedia } from './media';
import type { Painter, PictureCopy } from './painter';
import { buildScene, fromCopy, getDissolve, getLayersAt, getZoom, SceneArt } from './scene';
import { getSteadyZoom } from './steady';
import { getMediaTime } from './timeline';
import { loadFont, loadTitleFonts } from './titles';
import { toSeconds, type Clip, type Timeline } from './types';

/** The clip before, under a dissolve. */
const TAIL = 'tail';

/** Reads one video forward, picture by picture, and only as far as it's needed. */
export class ForwardReader {
  private readonly samples: AsyncGenerator<VideoSample, void, unknown>;
  private current: VideoSample | null = null;
  private next: VideoSample | null = null;
  private isDone = false;

  constructor(track: InputVideoTrack, from: number) {
    this.samples = new VideoSampleSink(track).samples(from);
  }

  /** The picture that shows at a time, in seconds. It stays open until the next one. */
  async read(time: number): Promise<VideoSample | null> {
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
  async draw(clip: Clip | undefined, time: number, sample: VideoSample | null): Promise<void> {
    if (sample || this.mainId !== clip?.id) {
      this.releaseMain();
      this.mainId = clip?.id ?? null;
      this.main = sample && clip ? this.painter.copy(sample, undefined, false, Math.max(1, clip.zoom?.from ?? 1, clip.zoom?.to ?? 1) * this.getCrop(clip)) : null;
    }
    const layers = getLayersAt(this.timeline, time).filter(({ text }) => !text);
    const dissolve = clip && getDissolve(this.timeline, clip);
    const isBlending = clip !== undefined && dissolve !== null && dissolve !== undefined && time < clip.start + dissolve.duration;
    const wanted = new Map(layers.map((layer) => [layer.id, layer]));
    if (isBlending) {
      wanted.set(TAIL, dissolve.before);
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
        copies.set(id, this.painter.copy(picture, undefined, false, Math.max(1, item.place?.size ?? 1) * getZoom(item, time) * this.getCrop(item)));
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
        tail: isBlending ? (this.art.getPhoto(this.getMedia(dissolve.before.mediaId)) ?? getCopy(TAIL)) : null,
        getMedia: this.getMedia,
        getLayer: ({ id, mediaId }) => this.art.getPhoto(this.getMedia(mediaId)) ?? getCopy(id),
      },
      this.art,
    );
    this.painter.compose(items, getLight(this.timeline, time), time / 10_000);
    copies.forEach((copy) => this.painter.release(copy));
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

  private async read(id: string, clip: Clip, time: number): Promise<VideoSample | null> {
    const track = this.getMedia(clip.mediaId)?.video;
    if (!track) {
      return null;
    }
    const seconds = toSeconds(getMediaTime(clip, time));
    const reader = this.readers.get(id) ?? new ForwardReader(track, seconds);
    this.readers.set(id, reader);
    return reader.read(seconds);
  }
}
