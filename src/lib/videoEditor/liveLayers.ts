import { range } from 'lodash-es';
import type { InputVideoTrack } from 'mediabunny';
import type { DecoderPool } from './decoders';
import type { OpenMedia } from './media';
import type { Painter, PictureCopy } from './painter';
import { Reel } from './reel';
import { fromCopy, getDissolve, getLayersAt, type ScenePicture } from './scene';
import { StillReader } from './stills';
import { getMediaTime, getReelSpeed, getVideoClips } from './timeline';
import { toSeconds, toTicks, type Clip, type Timeline } from './types';

/** How early the next ones begin to load, in ticks. */
const AHEAD = toTicks(1.2);

/** The small version is quick to read next to the main video, and has its own decoder. */
const getTrack = (media: OpenMedia | undefined): { track: InputVideoTrack; isCopy: boolean } | null => {
  const track = media?.copy?.video ?? media?.video;
  return track ? { track, isCopy: media?.copy?.video !== undefined && media.copy.video !== null } : null;
};

/** The videos on top of the main one, and clips that go on under a dissolve. */
export class LiveLayers {
  private readonly reels = new Map<string, Reel>();
  private readonly readers = new Map<string, StillReader>();
  private readonly stills = new Map<string, { copy: PictureCopy; time: number }>();
  private readonly lanes = new Map<string, number>();

  constructor(
    private readonly painter: Painter,
    private readonly decoders: DecoderPool,
    private readonly getMedia: (id: string) => OpenMedia | undefined,
  ) {}

  /** Call it on every refresh of the screen while the video plays. */
  play(timeline: Timeline, main: Clip | undefined, time: number, now: number): void {
    const wanted = new Map<string, () => Reel | null>();
    getLayersAt(timeline, time, AHEAD).forEach((clip) => {
      if (!clip.text) {
        wanted.set(clip.id, () => this.open(clip.id, clip, Math.max(time, clip.start), clip.start + clip.duration));
      }
    });
    const clips = getVideoClips(timeline);
    const next = clips[clips.findIndex(({ id }) => id === main?.id) + 1];
    [main, next].forEach((clip) => {
      const dissolve = clip && getDissolve(timeline, clip);
      if (clip && dissolve && time + AHEAD >= clip.start && time < clip.start + dissolve.duration) {
        wanted.set(getTailId(clip), () => this.open(getTailId(clip), dissolve.before, clip.start, clip.start + dissolve.duration));
      }
    });

    this.reels.forEach((reel, id) => {
      if (!wanted.has(id)) {
        reel.close();
        this.reels.delete(id);
      }
    });
    wanted.forEach((open, id) => {
      const reel = this.reels.get(id) ?? open();
      if (!reel) {
        return;
      }
      this.reels.set(id, reel);
      const clip = getLayersAt(timeline, time).find((item) => item.id === id) ?? (main && getTailId(main) === id && time >= main.start ? getDissolve(timeline, main)?.before : undefined);
      if (clip) {
        reel.take(toSeconds(getMediaTime(clip, time)), now);
      } else {
        reel.prepare();
      }
    });
  }

  /** The clip that plays has another id now, because it was cut. */
  rename(oldId: string, newId: string): void {
    const reel = this.reels.get(oldId);
    if (reel) {
      this.reels.delete(oldId);
      this.reels.set(newId, reel);
      this.lanes.set(newId, this.getLane(oldId));
    }
  }

  getPlaying(id: string): ScenePicture | null {
    const picture = this.reels.get(id)?.current;
    return picture ? fromCopy(picture) : null;
  }

  getPlayingTail(main: Clip | undefined): ScenePicture | null {
    return main ? this.getPlaying(getTailId(main)) : null;
  }

  /** Reads the exact pictures for a moment, for when nothing plays. */
  async read(timeline: Timeline, main: Clip | undefined, time: number): Promise<void> {
    const dissolve = main && getDissolve(timeline, main);
    const wanted = getLayersAt(timeline, time)
      .filter(({ text }) => !text)
      .map((clip) => ({ id: clip.id, clip }))
      .concat(main && dissolve && time < main.start + dissolve.duration ? [{ id: getTailId(main), clip: dissolve.before }] : []);
    this.stills.forEach(({ copy }, id) => {
      if (!wanted.some((item) => item.id === id)) {
        this.painter.release(copy);
        this.stills.delete(id);
        this.readers.get(id)?.close();
        this.readers.delete(id);
      }
    });
    for (const { id, clip } of wanted) {
      const found = getTrack(this.getMedia(clip.mediaId));
      const mediaTime = toSeconds(getMediaTime(clip, time));
      if (!found || this.stills.get(id)?.time === mediaTime) {
        continue;
      }
      const reader = this.readers.get(id) ?? new StillReader(found.track, this.decoders, this.painter, found.isCopy, this.getLane(id));
      this.readers.set(id, reader);
      const copy = await reader.read(Math.max(0, mediaTime)).catch(() => null);
      if (copy) {
        const before = this.stills.get(id);
        this.stills.set(id, { copy, time: mediaTime });
        if (before) {
          this.painter.release(before.copy);
        }
      }
    }
  }

  getStill(id: string): ScenePicture | null {
    const still = this.stills.get(id);
    return still && this.painter.holds(still.copy) ? fromCopy(still.copy) : null;
  }

  getStillTail(main: Clip | undefined): ScenePicture | null {
    return main ? this.getStill(getTailId(main)) : null;
  }

  closeReels(): void {
    this.reels.forEach((reel) => reel.close());
    this.reels.clear();
  }

  dispose(): void {
    this.closeReels();
    this.readers.forEach((reader) => reader.close());
    this.readers.clear();
    this.stills.forEach(({ copy }) => this.painter.release(copy));
    this.stills.clear();
  }

  /** The first one that no other clip uses, so there are never more decoders than clips at the same time. */
  private getLane(id: string): number {
    [...this.lanes.keys()].filter((key) => key !== id && !this.reels.has(key) && !this.readers.has(key)).forEach((key) => this.lanes.delete(key));
    const taken = [...this.lanes.values()];
    const lane = this.lanes.get(id) ?? range(1, taken.length + 2).find((item) => !taken.includes(item)) ?? 1;
    this.lanes.set(id, lane);
    return lane;
  }

  private open(id: string, clip: Clip, from: number, to: number): Reel | null {
    const found = getTrack(this.getMedia(clip.mediaId));
    return found && new Reel(clip.id, found.track, toSeconds(getMediaTime(clip, from)), toSeconds(getMediaTime(clip, to)), this.decoders, this.painter, {
      isCopy: found.isCopy,
      speed: getReelSpeed(clip),
      isBackward: clip.isReversed,
      lane: this.getLane(id),
    });
  }
}

const getTailId = ({ id }: Clip): string => `tail-${id}`;
