import { clamp, omit, partition } from 'lodash-es';
import { DRAFT_ID, findMask, hasDraft, type Mask, type Point } from './behind';
import { drawCaption, getCaptionMoment, isWhole, type CaptionMoment } from './captionArt';
import { getCaptionAt, getCaptionPlace, getCaptionStyle, getLookOf, getStyleOf, type CaptionLine } from './captions';
import { findInPicture, type ItemColor, type ItemMotion, type SceneItem } from './compositor';
import { addMotions, getEffect, joinMotions } from './effects';
import { isFontKnown, isFontLoaded, loadFont, loadOwnFonts } from './fonts';
import { moveAcross } from './framing';
import { getLight } from './levels';
import { getKeptView } from './keepInPlace';
import { getItemColor, getLookValues } from './looks';
import type { OpenMedia } from './media';
import { getViewAt, holdAt } from './moves';
import type { Painter, PictureCopy } from './painter';
import { getSteady } from './steady';
import { getLoop } from './stickers';
import { getEffectsAt, getMediaTime, getTrackClips, getVideoClips, VIDEO_TRACK_ID } from './timeline';
import { countShown, drawTitle, getApart, getAwayOf, getDesignOf, getMotionOf, getTitleMotion, hasTitleFonts, loadTitleFonts } from './titles';
import { getTransition } from './transitions';
import { SHAPE_RATIOS, toSeconds, type Captions, type Clip, type Timeline } from './types';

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

const getClipBefore = (timeline: Timeline, clip: Clip): Clip | undefined => {
  const clips = getVideoClips(timeline);
  return clips[clips.findIndex(({ id }) => id === clip.id) - 1];
};

/** A dissolve can't be longer than half of either clip. */
export const getLongestDissolve = (timeline: Timeline, clip: Clip): number => Math.min(clip.duration, getClipBefore(timeline, clip)?.duration ?? 0) / 2;

export const getDissolve = (timeline: Timeline, clip: Clip): { before: Clip; duration: number } | null => {
  if (!clip.dissolve || clip.trackId !== VIDEO_TRACK_ID) {
    return null;
  }
  const before = getClipBefore(timeline, clip);
  return before ? { before, duration: Math.min(clip.dissolve, getLongestDissolve(timeline, clip)) } : null;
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
  getEffectsAt(timeline, time).length > 0 ||
  getCaptionAt(timeline, time) !== null ||
  getLight(timeline, time) < 1 ||
  hasDraft() ||
  (main !== undefined &&
    (main.zoom !== undefined ||
      main.view !== undefined ||
      main.keep !== undefined ||
      main.points !== undefined ||
      main.keys !== undefined ||
      main.opacity !== undefined ||
      main.blur !== undefined ||
      main.crop !== undefined ||
      main.effect !== undefined ||
      main.backdrop !== undefined ||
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

/** Where a clip's picture is at a time, with a slow move across. */
const getView = (timeline: Timeline, clip: Clip, picture: ScenePicture, time: number, steady: Float32Array | null): SceneItem['view'] =>
  clip.keep
    ? getKeptView({
        keep: clip.keep,
        view: getViewAt(clip, time),
        fit: clip.fit,
        picture: (picture.width * (picture.part?.[2] ?? 1)) / (picture.height * (picture.part?.[3] ?? 1)),
        ratio: SHAPE_RATIOS[timeline.shape],
        zoom: getZoom(clip, time),
        steady,
        seconds: picture.seconds ?? toSeconds(getMediaTime(clip, time)),
      })
    : clip.zoom?.across
    ? moveAcross(getViewAt(clip, time), (picture.width * (picture.part?.[2] ?? 1)) / (picture.height * (picture.part?.[3] ?? 1)), SHAPE_RATIOS[timeline.shape], clip.fit, getZoom(clip, time), clip.zoom.across, clamp((time - clip.start) / clip.duration, 0, 1))
    : getViewAt(clip, time);

/** The largest blur there is, as a part of the frame. */
const MOST_BLUR = 0.07;
/** Letters can't be read anymore long before that, and there is only a little room around them. */
const MOST_TITLE_BLUR = 0.035;
/** Strong blur needs smaller steps at the beginning, where every bit shows. */
const getSoft = ({ blur = 0, text }: Clip, other = 0): number => Math.hypot((text ? MOST_TITLE_BLUR : MOST_BLUR) * blur ** 1.5, other);

/** Finds the outlines for color work on only a part of the picture. Where nothing was followed, that work is left out. */
const placeAreas = (color: ItemColor | null, mediaId: string, seconds: number): ItemColor | null =>
  color?.before?.some(({ only }) => only)
    ? {
        ...color,
        before: color.before.flatMap((stage) => {
          const mask = stage.only && findMask({ behind: stage.only.cutouts }, mediaId, seconds);
          return !stage.only ? [stage] : mask ? [{ ...stage, mask }] : [];
        }),
      }
    : color;

/** A clip of the video itself, with its own effect and what a transition does to it. */
const buildClip = (timeline: Timeline, source: Clip, picture: ScenePicture, time: number, media: OpenMedia | undefined, motion: ItemMotion): SceneItem => {
  // Its view goes on by itself, because a slow move across needs the time too
  const clip = { ...holdAt(source, time), view: source.view };
  const steady = steadyClip(clip, media, picture, time);
  const own = clip.effect ? joinMotions(getEffect(clip.effect, toSeconds(time - clip.start)), motion) : motion;
  const moved = addMotions(own, getEffectsAt(timeline, time).flatMap(({ effect, start }) => (effect ? [getEffect(effect, toSeconds(time - start))] : [])));
  return {
    ...picture,
    ...moved,
    fit: clip.fit,
    view: getView(timeline, clip, picture, time, steady),
    zoom: getZoom(clip, time) * (moved.zoom ?? 1),
    look: getLookValues(timeline, clip),
    color: placeAreas(getItemColor(timeline, clip, media?.log), clip.mediaId, picture.seconds ?? toSeconds(getMediaTime(clip, time))),
    steady,
    hasBackdrop: clip.backdrop === 'blur',
    opacity: (moved.opacity ?? 1) * (clip.opacity ?? 1),
    soft: getSoft(clip, moved.soft),
    crop: clip.crop,
  };
};

/** Which place of a clip's own picture someone tapped in the frame. */
export const findTapped = (timeline: Timeline, clip: Clip, size: { width: number; height: number }, media: OpenMedia | undefined, time: number, tap: Point): Point => {
  const steady = getSteady(media?.motion, clip.steady, toSeconds(getMediaTime(clip, time)));
  const view = clip.keep
    ? getKeptView({ keep: clip.keep, view: getViewAt(clip, time), fit: clip.fit, picture: size.width / size.height, ratio: SHAPE_RATIOS[timeline.shape], zoom: getZoom(clip, time), steady, seconds: toSeconds(getMediaTime(clip, time)) })
    : getViewAt(clip, time);
  return findInPicture({ ...size, fit: clip.fit, view, zoom: getZoom(clip, time), steady }, SHAPE_RATIOS[timeline.shape], tap);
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
  /** The clips of the video in this frame, and how much of each one is there. */
  const under: { item: SceneItem; mediaId: string; seconds: number; part: number }[] = [];
  const addUnder = (clip: Clip, picture: ScenePicture, motion: ItemMotion, part: number) => {
    const item = buildClip(timeline, clip, picture, time, getMedia(clip), motion);
    items.push(item);
    under.push({ item, mediaId: clip.mediaId, seconds: picture.seconds ?? toSeconds(getMediaTime(clip, time)), part });
  };
  if (main && sources.main) {
    const dissolve = getDissolve(timeline, main);
    const passed = time - main.start;
    const isBlending = dissolve !== null && sources.tail !== null && passed < dissolve.duration;
    const { before, after } = isBlending ? getTransition(main.transition ?? 'blend', clamp(passed / dissolve.duration, 0, 1)) : { before: {}, after: {} };
    if (isBlending && sources.tail) {
      addUnder(dissolve.before, sources.tail, before, 1 - clamp(passed / dissolve.duration, 0, 1));
    }
    addUnder(main, sources.main, after, 1);
  }
  // What someone is choosing right now lights up
  under.forEach(({ item, mediaId, seconds, part }) => {
    const mask = hasDraft() && findMask({ behind: [DRAFT_ID] }, mediaId, seconds);
    if (mask) {
      items.push({ ...item, mask, hasBackdrop: false, opacity: (item.opacity ?? 1) * part, isLit: true });
    }
  });
  const findFront = (clip: Clip): { mask: Mask; item: SceneItem; part: number }[] =>
    clip.behind
      ? under.flatMap(({ item, mediaId, seconds, part }) => {
          const mask = findMask(clip, mediaId, seconds);
          return mask ? [{ mask, item, part }] : [];
        })
      : [];
  const layers = getLayersAt(timeline, time).map((clip) => ({ clip, front: findFront(clip) }));
  // What is behind someone in the video is also under everything else on top of it
  const [behind, others] = partition(layers, ({ front }) => front.length > 0);
  [...behind, ...others].forEach(({ clip: source, front }) => {
    const clip = holdAt(source, time);
    const { start, duration, fadeIn = 0, fadeOut = 0, place } = clip;
    if (!place) {
      return;
    }
    if (clip.text) {
      const motion = sources.isStill ? 'none' : getMotionOf(clip.text);
      const title = art.getTitle(clip, countShown(clip.text, motion, toSeconds(time - start), toSeconds(duration)), getApart(motion, toSeconds(time - start), toSeconds(duration)));
      if (title) {
        const { opacity, zoom, down, across, soft } = getTitleMotion(clip.text, motion, sources.isStill ? 'cut' : getAwayOf(clip.text), toSeconds(time - start), toSeconds(duration));
        const loop = getLoop(sources.isStill ? undefined : clip.text.loop, toSeconds(time - start));
        const zoomed = zoom * loop.zoom * place.size;
        items.push({ ...title.picture, place: { ...place, x: place.x + across, y: place.y + down + loop.down, size: title.width * zoomed, turn: place.turn + loop.turn }, opacity, soft: getSoft(clip, soft) });
        // The same picture again, but only the person or the thing that is in front
        front.forEach(({ mask, item, part }) => items.push({ ...item, mask, hasBackdrop: false, opacity: (item.opacity ?? 1) * part, isLit: mask.cutout.id === DRAFT_ID }));
      }
      return;
    }
    const picture = sources.getLayer(clip);
    if (picture) {
      const comes = fadeIn > 0 ? clamp((time - start) / fadeIn, 0, 1) : 1;
      const goes = fadeOut > 0 ? clamp((start + duration - time) / fadeOut, 0, 1) : 1;
      // The look of the whole video isn't for what is on top of it
      const own = { ...timeline, look: undefined, steps: undefined };
      items.push({ ...picture, place, zoom: getZoom(clip, time), opacity: comes * goes, look: getLookValues(own, clip), color: getItemColor(own, clip, getMedia(clip)?.log), steady: steadyClip(clip, getMedia(clip), picture, time), soft: getSoft(clip), crop: clip.crop });
    }
  });
  const caption = getCaptionAt(timeline, time);
  const captions = timeline.captions && getLookOf(timeline.captions, caption?.line.look);
  // A paused video shows all of it, like titles
  const moment = caption && captions && (sources.isStill ? { active: caption.active } : getCaptionMoment(captions, caption.line.words, caption.active, time));
  const written = caption && captions && moment && art.getCaption(captions, caption.line, moment);
  if (caption && captions && written) {
    const { active } = getCaptionStyle(captions.style);
    const since = toSeconds(time - (active === 'only' ? caption.line.words[caption.active].start : caption.line.start));
    const zoom = sources.isStill || active === 'none' || !isWhole(captions) ? 1 : 0.9 + 0.1 * clamp(since / POP, 0, 1);
    items.push({ ...written.picture, place: { x: 0.5, y: getCaptionPlace({ ...timeline, captions }), size: written.width * zoom, turn: 0, opacity: 1 } });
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

  /** Shown is how many letters are there already, or undefined for all of them. */
  getTitle({ text }: Clip, shown?: number, apart?: number): TitlePicture | null {
    if (!text) {
      return null;
    }
    const { width, height } = this.painter.getSize();
    const isReady = text.sticker !== undefined || hasTitleFonts(text);
    if (!isReady) {
      void loadTitleFonts(text).then(() => hasTitleFonts(text) && this.onReady());
    }
    const key = JSON.stringify([text, getDesignOf(text).title.font, width, height, isReady, shown, apart]);
    const known = this.titles.get(key);
    if (known && this.painter.holds(known.copy)) {
      return known;
    }
    const drawn = drawTitle(text, width, height, shown, apart);
    if (!drawn) {
      return null;
    }
    // Typing makes a new one with every letter
    [...this.titles].slice(0, Math.max(0, this.titles.size - MOST_TITLES)).forEach(([old, { copy: unused }]) => {
      this.painter.forget(unused);
      this.titles.delete(old);
    });
    const copy = this.painter.load(drawn.canvas, drawn.canvas.width, drawn.canvas.height);
    const title = { copy, width: drawn.width, picture: { texture: copy.texture, width: copy.width, height: copy.height } };
    this.titles.set(key, title);
    return title;
  }

  getCaption(captions: Captions, line: CaptionLine, moment: CaptionMoment): TitlePicture | null {
    const look = omit(captions, 'words', 'heard', 'y');
    const style = getStyleOf(look);
    const { width, height } = this.painter.getSize();
    const isReady = isFontKnown(look.font) && isFontLoaded(style.font);
    if (!isReady) {
      void loadOwnFonts().then(() => loadFont(getStyleOf(look).font)).then(this.onReady, () => undefined);
    }
    const texts = line.words.map(({ text }) => text);
    const lit = line.words.flatMap(({ isLit }, index) => (isLit ? [index] : []));
    const key = JSON.stringify([texts, style.active === 'none' && moment.shown === undefined ? 0 : moment, style.font, look, width, height, isReady, lit]);
    const known = this.captions.get(key);
    if (known && this.painter.holds(known.copy)) {
      return known;
    }
    const drawn = drawCaption(texts, moment, look, width, height, lit);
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
