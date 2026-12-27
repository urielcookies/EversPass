import { clamp } from 'lodash-es';
import { drawCaption } from './captionArt';
import { getCaptionAt, getCaptionPlace, getCaptionStyle, type CaptionLine } from './captions';
import type { SceneItem } from './compositor';
import { getLight } from './levels';
import { getItemColor, getLookValues } from './looks';
import type { OpenMedia } from './media';
import type { Painter, PictureCopy } from './painter';
import { getSteady } from './steady';
import { getMediaTime, getTrackClips, getVideoClips, VIDEO_TRACK_ID } from './timeline';
import { drawTitle, getTitleDesign, getTitleMotion, hasTitleFonts, isFontLoaded, loadFont, loadTitleFonts } from './titles';
import { toSeconds, type Clip, type Timeline } from './types';

const MOST_TITLES = 24;
const MOST_CAPTIONS = 40;
/** The word that is being said grows into its place, in seconds. */
const POP = 0.12;

/** A picture for the scene, from a video, a photo or the timeline's small pictures. */
export type ScenePicture = Pick<SceneItem, 'texture' | 'width' | 'height' | 'isUpsideDown' | 'part'> & {
  /** Its exact moment in the file, when that's known. */
  seconds?: number;
};

export const fromCopy = ({ texture, width, height, timestamp }: PictureCopy): ScenePicture => ({ texture, width, height, isUpsideDown: true, seconds: timestamp });

/** Takes the shaking out of a picture, by where the camera was at that very moment. */
const steadyClip = (clip: Clip, media: OpenMedia | undefined, picture: ScenePicture, time: number) =>
  getSteady(media?.motion, clip.steady, picture.seconds ?? toSeconds(getMediaTime(clip, time)));

/** A dissolve can't be longer than half of either clip. */
export const getDissolve = (timeline: Timeline, clip: Clip): { before: Clip; duration: number } | null => {
  if (!clip.dissolve || clip.trackId !== VIDEO_TRACK_ID) {
    return null;
  }
  const clips = getVideoClips(timeline);
  const before = clips[clips.findIndex(({ id }) => id === clip.id) - 1];
  return before ? { before, duration: Math.min(clip.dissolve, before.duration / 2, clip.duration / 2) } : null;
};

/** What is on top of the video at a time, from the bottom to the top. */
export const getLayersAt = (timeline: Timeline, time: number, ahead = 0): Clip[] =>
  timeline.tracks
    .filter(({ kind, isMuted }) => (kind === 'layer' || kind === 'text') && !isMuted)
    .reverse()
    .flatMap(({ id }) => getTrackClips(timeline, id).filter(({ start, duration }) => time + ahead >= start && time < start + duration));

/** Whether a frame is more than the video's own picture. Everything else is drawn the quick way. */
export const needsScene = (timeline: Timeline, main: Clip | undefined, time: number, media: OpenMedia | undefined): boolean =>
  media?.picture !== undefined ||
  getLayersAt(timeline, time).length > 0 ||
  getCaptionAt(timeline, time) !== null ||
  getLight(timeline, time) < 1 ||
  (main !== undefined &&
    (main.zoom !== undefined ||
      Boolean(main.steady && media?.motion) ||
      getLookValues(timeline, main) !== null || getItemColor(timeline, main, media?.log) !== null || time - main.start < (getDissolve(timeline, main)?.duration ?? 0)));

/** How close a clip is at a time. */
export const getZoom = ({ zoom, start, duration }: Clip, time: number): number => {
  if (!zoom) {
    return 1;
  }
  const { from, to, over } = zoom;
  const part = clamp((time - start) / (over ?? duration), 0, 1);
  return from + (to - from) * (over ? 1 - (1 - part) ** 3 : part);
};

export interface SceneSources {
  main: ScenePicture | null;
  /** The clip before, where it goes on under a dissolve. */
  tail: ScenePicture | null;
  getLayer: (clip: Clip) => ScenePicture | null;
  getMedia: (id: string) => OpenMedia | undefined;
  /** Nothing plays, so titles show as they are and not on their way in. */
  isStill?: boolean;
}

/** Everything on a frame, from the bottom to the top. */
export const buildScene = (timeline: Timeline, main: Clip | undefined, time: number, sources: SceneSources, art: SceneArt): SceneItem[] => {
  const items: SceneItem[] = [];
  const getMedia = ({ mediaId }: Clip) => sources.getMedia(mediaId);
  if (main && sources.main) {
    const dissolve = getDissolve(timeline, main);
    const passed = time - main.start;
    const isBlending = dissolve !== null && sources.tail !== null && passed < dissolve.duration;
    if (isBlending && sources.tail) {
      items.push({ ...sources.tail, fit: dissolve.before.fit, zoom: getZoom(dissolve.before, time), look: getLookValues(timeline, dissolve.before), color: getItemColor(timeline, dissolve.before, getMedia(dissolve.before)?.log), steady: steadyClip(dissolve.before, getMedia(dissolve.before), sources.tail, time) });
    }
    items.push({
      ...sources.main,
      fit: main.fit,
      zoom: getZoom(main, time),
      look: getLookValues(timeline, main),
      color: getItemColor(timeline, main, getMedia(main)?.log),
      steady: steadyClip(main, getMedia(main), sources.main, time),
      opacity: isBlending ? clamp(passed / dissolve.duration, 0, 1) : 1,
    });
  }
  getLayersAt(timeline, time).forEach((clip) => {
    const { start, duration, fadeIn = 0, fadeOut = 0, place } = clip;
    if (!place) {
      return;
    }
    if (clip.text) {
      const title = art.getTitle(clip);
      if (title) {
        const design = getTitleDesign(clip.text.design);
        const { opacity, zoom, down } = getTitleMotion(sources.isStill ? 'none' : design.motion, toSeconds(time - start), toSeconds(duration));
        const zoomed = zoom * place.size;
        items.push({ ...title.picture, place: { ...place, y: place.y + down, size: title.width * zoomed }, opacity });
      }
      return;
    }
    const picture = sources.getLayer(clip);
    if (picture) {
      const comes = fadeIn > 0 ? clamp((time - start) / fadeIn, 0, 1) : 1;
      const goes = fadeOut > 0 ? clamp((start + duration - time) / fadeOut, 0, 1) : 1;
      // The look of the whole video isn't for what is on top of it
      const own = { ...timeline, look: undefined };
      items.push({ ...picture, place, zoom: getZoom(clip, time), opacity: comes * goes, look: getLookValues(own, clip), color: getItemColor(own, clip, getMedia(clip)?.log), steady: steadyClip(clip, getMedia(clip), picture, time) });
    }
  });
  const caption = getCaptionAt(timeline, time);
  const written = caption && art.getCaption(timeline, caption.line, caption.active);
  if (caption && written) {
    const { active } = getCaptionStyle(timeline.captions?.style ?? '');
    const since = toSeconds(time - (active === 'only' ? caption.line.words[caption.active].start : caption.line.start));
    const zoom = sources.isStill || active === 'none' ? 1 : 0.9 + 0.1 * clamp(since / POP, 0, 1);
    items.push({ ...written.picture, place: { x: 0.5, y: getCaptionPlace(timeline), size: written.width * zoom, turn: 0, opacity: 1 } });
  }
  return items;
};

interface TitlePicture {
  picture: ScenePicture;
  copy: PictureCopy;
  width: number;
}

/** Photos and titles, kept on the graphics chip while they're needed. */
export class SceneArt {
  private readonly titles = new Map<string, TitlePicture>();
  private readonly captions = new Map<string, TitlePicture>();
  private readonly pictures = new Map<TexImageSource, PictureCopy>();

  constructor(
    private readonly painter: Painter,
    /** A title's letters arrived, so what's on the screen should be drawn again. */
    private readonly onReady: () => void = () => undefined,
  ) {}

  getTitle({ text }: Clip): TitlePicture | null {
    if (!text) {
      return null;
    }
    const { width, height } = this.painter.getSize();
    const isReady = hasTitleFonts(text.design);
    if (!isReady) {
      void loadTitleFonts(text.design).then(() => hasTitleFonts(text.design) && this.onReady());
    }
    const key = JSON.stringify([text, width, height, isReady]);
    const known = this.titles.get(key);
    if (known && this.painter.holds(known.copy)) {
      return known;
    }
    const drawn = drawTitle(text, width, height);
    if (!drawn) {
      return null;
    }
    // Typing makes a new one with every letter
    if (this.titles.size > MOST_TITLES) {
      this.titles.forEach(({ copy }) => this.painter.forget(copy));
      this.titles.clear();
    }
    const copy = this.painter.load(drawn.canvas, drawn.canvas.width, drawn.canvas.height);
    const title = { copy, width: drawn.width, picture: { texture: copy.texture, width: copy.width, height: copy.height } };
    this.titles.set(key, title);
    return title;
  }

  getCaption({ captions }: Timeline, line: CaptionLine, active: number): TitlePicture | null {
    if (!captions) {
      return null;
    }
    const style = getCaptionStyle(captions.style);
    const { width, height } = this.painter.getSize();
    const isReady = isFontLoaded(style.font);
    if (!isReady) {
      void loadFont(style.font).then(this.onReady, () => undefined);
    }
    const texts = line.words.map(({ text }) => text);
    const key = JSON.stringify([texts, style.active === 'none' ? 0 : active, style.id, captions.color, captions.size, width, height, isReady]);
    const known = this.captions.get(key);
    if (known && this.painter.holds(known.copy)) {
      return known;
    }
    const drawn = drawCaption(texts, active, style, captions.color ?? style.color, captions.size ?? 1, width, height);
    if (!drawn) {
      return null;
    }
    // The oldest ones were said a while ago
    [...this.captions].slice(0, Math.max(0, this.captions.size - MOST_CAPTIONS)).forEach(([old, { copy }]) => {
      this.painter.forget(copy);
      this.captions.delete(old);
    });
    const copy = this.painter.load(drawn.canvas, drawn.canvas.width, drawn.canvas.height);
    const caption = { copy, width: drawn.width, picture: { texture: copy.texture, width: copy.width, height: copy.height } };
    this.captions.set(key, caption);
    return caption;
  }

  getPhoto(media: OpenMedia | undefined): ScenePicture | null {
    return media?.picture ? this.getPicture(media.picture, media.picture.width, media.picture.height) : null;
  }

  getPicture(source: TexImageSource, width: number, height: number): ScenePicture {
    const known = this.pictures.get(source);
    const copy = known && this.painter.holds(known) ? known : this.painter.load(source, width, height);
    this.pictures.set(source, copy);
    return { texture: copy.texture, width, height };
  }

  dispose(): void {
    this.titles.forEach(({ copy }) => this.painter.forget(copy));
    this.captions.forEach(({ copy }) => this.painter.forget(copy));
    this.captions.clear();
    this.pictures.forEach((copy) => this.painter.forget(copy));
    this.titles.clear();
    this.pictures.clear();
  }
}
