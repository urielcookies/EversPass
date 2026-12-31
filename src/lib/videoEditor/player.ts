import { clamp, isEqual, omit } from 'lodash-es';
import { AudioBufferSink, type InputVideoTrack } from 'mediabunny';
import { SteadyClock } from './clock';
import { DecoderPool } from './decoders';
import { getSound, type OpenMedia } from './media';
import { getViewAt } from './moves';
import type { Painter, PictureCopy } from './painter';
import { Reel } from './reel';
import { Scrubber } from './scrubber';
import type { StripCell } from './strips';
import { followLevels, getLevelPoints, getLight, isAudible, isPlainLevel } from './levels';
import { markHeavy, playsLight } from './lightPreview';
import { LiveLayers } from './liveLayers';
import { getViewZoom } from './framing';
import { buildScene, fromCopy, getDissolve, getZoom, needsScene, SceneArt, type ScenePicture, type SceneSources } from './scene';
import { createClipVolume, createMix } from './sound';
import { readStretched } from './stretch';
import { StillReader } from './stills';
import { changesSound, getEnd, getLength, getMediaTime, getReelSpeed, getSpeedAt, getTopSpeed, getVideoClipAt, getVideoClips } from './timeline';
import { SHAPE_RATIOS, toSeconds, toTicks, type Clip, type Timeline } from './types';

/** Seconds of sound to have ready, and how early to open the next clip. */
const SOUND_AHEAD = 1.2;
const CLIP_AHEAD = 1.5;
const FIRST_FRAME_WAIT_MS = 2_000;
/** iPhones say the sound is on a moment before its clock moves. */
const SOUND_WAIT_MS = 600;
/** Longer delays than this, in seconds, are wrong. Safari reports impossible ones at first. */
const LONGEST_DELAY = 0.6;
/** A decoder that stopped gets another try this often, and only a few times in a row. */
const REOPEN_MS = 500;
const MAX_REOPENS = 6;
/** The longest the playhead stands still, in seconds, where it waits for the next picture. */
const LONGEST_STILL = 0.1;
/** Where the next clip loads gently: the shortest time between two of its pictures, and the longest it waits for a refresh with nothing else to draw. */
const GENTLE_GAP = 0.016;
const GENTLE_WAIT = 0.034;
/** Seconds. Right after the start the decoder is still busy, so the next clip waits this long, unless its turn is this close. */
const GENTLE_START = 0.6;
const GENTLE_CLOSEST = 0.7;
/** Later than this, skipping ahead beats catching up. */
const MAX_DELAY = 0.6;
/** Two moves within this time are one movement, and the sharp picture comes this long after the last. */
const MOVING_MS = 140;
/** How long nothing has to happen before the pictures nearby are read, so the next touch finds them ready. */
const WARM_UP_MS = 250;
/** A sharper picture is worth being this much farther from the finger, in seconds. */
const SHARP_LEAD = 0.25;
/** Faster than this, only the small version can be read quickly enough. */
const FAST = 1.6;
/** Pictures this late, in seconds, are easy to see. When that adds up to this much in one clip, the device can't keep up. */
const SEEN_DELAY = 0.15;
const MOST_LATE = 0.7;
/** Longer than this since the last refresh was another reason, like another tab. */
const LONGEST_REFRESH = 0.1;

interface PlayerHandlers {
  onTime: (time: number) => void;
  onPlayingChange: (isPlaying: boolean) => void;
  /** A finger began or stopped sliding through the video. */
  onMovingChange: (isMoving: boolean) => void;
  /** A small picture that is ready for a moment of a file, in seconds. */
  findCell: (mediaId: string, seconds: number) => StripCell | null;
  /** This device can't keep up with a clip, so its lighter copy plays from now on. */
  onHeavy: (hasCopy: boolean) => void;
}

const wait = (ms: number): Promise<void> => new Promise((resolve) => window.setTimeout(resolve, ms));

/** Plays a timeline. The sound keeps the time, and pictures follow it. */
/** What only changes how a video looks, so it can go on playing. */
const LOOKS_ONLY = ['look', 'camera', 'grade', 'steps', 'view', 'fit', 'zoom', 'steady', 'keep', 'place', 'opacity', 'blur', 'crop', 'text'] as const;

const playsTheSame = (before: Timeline, after: Timeline): boolean =>
  before.shape === after.shape &&
  isEqual(before.tracks, after.tracks) &&
  isEqual([before.fadeIn, before.fadeOut, before.songUnder], [after.fadeIn, after.fadeOut, after.songUnder]) &&
  before.clips.length === after.clips.length &&
  before.clips.every((clip, index) => clip === after.clips[index] || isEqual(omit(clip, LOOKS_ONLY), omit(after.clips[index], LOOKS_ONLY)));

/** A clip that became two where they still play like one. */
interface Cut {
  oldId: string;
  newId: string;
  at: number;
}

const findCut = (before: Timeline, after: Timeline): Cut | null => {
  const index = after.clips.findIndex(({ id }, place) => id !== before.clips[place]?.id);
  const [old, first, second] = [before.clips[index - 1], after.clips[index - 1], after.clips[index]];
  const isCut =
    after.clips.length === before.clips.length + 1 &&
    old !== undefined &&
    old !== first &&
    old.id === first.id &&
    first.trackId === second.trackId &&
    first.start === old.start &&
    getEnd(first) === second.start &&
    getEnd(second) === getEnd(old) &&
    second.mediaId === old.mediaId &&
    Math.abs(getMediaTime(old, second.start) - getMediaTime(second, second.start)) <= 1 &&
    isEqual(after.tracks, before.tracks) &&
    after.clips.every((clip, place) => clip === first || clip === second || clip === before.clips[place > index ? place - 1 : place]);
  return isCut ? { oldId: old.id, newId: second.id, at: second.start } : null;
};

export class Player {
  private timeline: Timeline;
  private time = 0;
  private isPlaying = false;
  /** How fast only the pictures move, where less than zero is backward. Zero when they don't. */
  private pictureRate = 0;
  /** Changes on every start and stop, so work from an earlier one knows to end. */
  private run = 0;
  private sound: AudioContext | null = null;
  private mix: GainNode | null = null;
  private output: GainNode | null = null;
  private startedAt = 0;
  private clock = new SteadyClock();
  private readonly decoders = new DecoderPool();
  private startTime = 0;
  private reel: Reel | null = null;
  private nextReel: Reel | null = null;
  /** Waits at the playhead while nothing happens, so playing starts right away. */
  private standby: { reel: Reel; time: number } | null = null;
  private reopened = { count: 0, at: 0 };
  private toldAt = -Infinity;
  private preparedAt = -Infinity;
  /** How long pictures were late in the clip that plays, and when that was last looked at. */
  private late = { clipId: '', seconds: 0, at: 0 };
  private soundingClips = new Set<string>();
  private reader: { mediaId: string; stills: StillReader } | null = null;
  private scrubber: { track: InputVideoTrack; mediaId: string; pictures: Scrubber } | null = null;
  private isScrubbing = false;
  /** What the finger sees right now, so nothing is drawn twice. */
  private scrubbed: unknown = null;
  private movedAt = 0;
  private exactTimer: number | undefined;
  private warmTimer: number | undefined;
  private still: { key: string; zoom: number; copy: PictureCopy } | null = null;
  private peeked: { clip: Clip; time: number } | null = null;
  private isDrawing = false;
  private needsDrawing = false;
  private isDisposed = false;
  private readonly layers: LiveLayers;
  private readonly art: SceneArt;

  constructor(
    private readonly painter: Painter,
    private readonly getMedia: (id: string) => OpenMedia | undefined,
    timeline: Timeline,
    private readonly handlers: PlayerHandlers,
  ) {
    this.timeline = timeline;
    this.layers = new LiveLayers(painter, this.decoders, getMedia);
    this.art = new SceneArt(painter, () => this.redraw());
    document.addEventListener('visibilitychange', this.handleHidden);
  }

  getTime(): number {
    return this.time;
  }

  setTimeline(timeline: Timeline): void {
    if (timeline === this.timeline) {
      return;
    }
    if (this.isPlaying && playsTheSame(this.timeline, timeline)) {
      this.timeline = timeline;
      return;
    }
    const cut = this.isPlaying ? findCut(this.timeline, timeline) : null;
    if (cut && this.time >= cut.at) {
      this.timeline = timeline;
      this.goOnAfter(cut);
      return;
    }
    this.pause();
    this.closeStandby();
    this.timeline = timeline;
    this.setTime(this.time);
    this.redraw();
  }

  seek(time: number): void {
    this.pause();
    this.setTime(time);
    this.move();
  }

  /** Shows a moment of a clip without moving there, for trimming. */
  peek(clip: Clip | null, time = 0): void {
    this.peeked = clip && { clip, time };
    if (clip) {
      this.move();
    } else {
      this.redraw();
    }
  }

  /** How fast the video moves right now, or zero. */
  getRate(): number {
    return this.isPlaying ? 1 : this.pictureRate;
  }

  /** Plays faster or backward, only with pictures. */
  shuttle(rate: number): void {
    this.pause();
    if (rate === 1) {
      void this.play();
      return;
    }
    const length = getLength(this.timeline);
    if (length === 0 || (rate < 0 ? this.time === 0 : this.time >= length)) {
      return;
    }
    this.run += 1;
    const { run } = this;
    this.pictureRate = rate;
    this.peeked = null;
    this.handlers.onPlayingChange(true);
    let last = performance.now();
    const step = (now: number) => {
      if (run !== this.run) {
        return;
      }
      this.setTime(this.time + toTicks((clamp(now - last, 0, LONGEST_REFRESH * 1000) / 1000) * rate));
      last = now;
      this.move();
      if (rate < 0 ? this.time <= 0 : this.time >= getLength(this.timeline)) {
        this.pause();
        return;
      }
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  toggle(): void {
    if (this.getRate() !== 0) {
      this.pause();
    } else {
      void this.play();
    }
  }

  pause(): void {
    if (this.pictureRate !== 0) {
      this.run += 1;
      this.pictureRate = 0;
      this.handlers.onPlayingChange(false);
      return;
    }
    if (!this.isPlaying) {
      return;
    }
    this.run += 1;
    this.isPlaying = false;
    this.toldAt = -Infinity;
    this.handlers.onTime(this.time);
    const isKept = this.keepReel();
    this.closeReels();
    this.output?.gain.setTargetAtTime(0, this.sound?.currentTime ?? 0, 0.01);
    const output = this.output;
    window.setTimeout(() => output?.disconnect(), 100);
    this.output = null;
    this.handlers.onPlayingChange(false);
    if (!isKept) {
      this.redraw();
    }
  }

  async play(): Promise<void> {
    if (this.pictureRate !== 0) {
      this.pause();
    }
    const length = getLength(this.timeline);
    if (this.isPlaying || length === 0) {
      return;
    }
    this.run += 1;
    const { run } = this;
    this.isPlaying = true;
    this.peeked = null;
    this.stopMoving();
    window.clearTimeout(this.exactTimer);
    window.clearTimeout(this.warmTimer);
    this.closeReader();
    this.closeScrubber();
    this.handlers.onPlayingChange(true);
    if (this.time >= length - toTicks(0.05)) {
      this.setTime(0);
    }

    // Made inside the tap, because phones don't allow sound otherwise
    this.sound ??= new AudioContext({ latencyHint: 'balanced' });
    // Leaving the video while it waits for a tap closes it
    void this.sound.resume().catch(() => undefined);
    this.output = this.sound.createGain();
    this.mix ??= createMix(this.sound);
    this.output.connect(this.mix);
    this.soundingClips.clear();
    this.reopened = { count: 0, at: 0 };

    const clip = getVideoClipAt(this.timeline, this.time);
    if (this.standby?.time === this.time && this.standby.reel.canPlay) {
      this.reel = this.standby.reel;
      this.standby = null;
    } else {
      this.closeStandby();
      this.reel = clip ? this.openReel(clip, this.time) : null;
    }
    const giveUpAt = performance.now() + FIRST_FRAME_WAIT_MS;
    while (this.reel && !this.reel.isReady && performance.now() < giveUpAt && run === this.run) {
      this.reel.prepare();
      await wait(8);
    }
    const before = this.sound.currentTime;
    const goOnAt = performance.now() + SOUND_WAIT_MS;
    while (this.sound.currentTime === before && performance.now() < goOnAt && run === this.run) {
      this.reel?.prepare();
      await wait(4);
    }
    if (run !== this.run) {
      return;
    }
    this.startTime = toSeconds(this.time);
    this.startedAt = this.sound.currentTime + 0.06;
    this.clock = new SteadyClock();
    requestAnimationFrame((now) => this.tick(run, now / 1000));
  }

  /** Something about how clips are read changed. */
  refresh(): void {
    this.pause();
    this.closeStandby();
    this.redraw();
  }

  redraw(): void {
    // The sharp picture comes when the movement ends
    if (this.isScrubbing) {
      return;
    }
    if (this.isDrawing) {
      this.needsDrawing = true;
      return;
    }
    void this.drawStill();
  }

  dispose(): void {
    this.isDisposed = true;
    window.clearTimeout(this.warmTimer);
    this.pause();
    document.removeEventListener('visibilitychange', this.handleHidden);
    this.stopMoving();
    window.clearTimeout(this.exactTimer);
    this.closeReader();
    this.closeScrubber();
    this.closeStandby();
    this.layers.dispose();
    this.art.dispose();
    this.decoders.dispose();
    this.still = null;
    void this.sound?.close().catch(() => undefined);
  }

  private readonly handleHidden = () => {
    if (document.hidden) {
      this.pause();
      this.closeReader();
      this.closeScrubber();
      this.closeStandby();
      this.layers.dispose();
      // Other apps can need the decoders
      this.decoders.close();
    }
  };

  /** The pictures and the sound that play already are right for the new half too. */
  private goOnAfter({ oldId, newId }: Cut): void {
    if (this.soundingClips.has(oldId)) {
      this.soundingClips.add(newId);
    }
    if (this.reel?.clipId === oldId) {
      this.reel.clipId = newId;
    }
    this.layers.rename(oldId, newId);
  }

  private setTime(time: number): void {
    this.time = Math.round(clamp(time, 0, getLength(this.timeline)));
    this.handlers.onTime(this.time);
  }

  private openReel(clip: Clip, time: number): Reel | null {
    const media = this.getMedia(clip.mediaId);
    const copy = getTopSpeed(clip) > FAST || clip.isReversed || (media && playsLight(media)) ? media?.copy?.video : null;
    const video = copy ?? media?.video;
    if (!video) {
      return null;
    }
    const from = getMediaTime(clip, Math.max(time, clip.start));
    return new Reel(clip.id, video, toSeconds(from), toSeconds(getMediaTime(clip, clip.start + clip.duration)), this.decoders, this.painter, {
      isCopy: Boolean(copy),
      speed: getReelSpeed(clip),
      isBackward: clip.isReversed,
    });
  }

  private closeReader(): void {
    this.reader?.stills.close();
    this.reader = null;
  }

  private closeScrubber(): void {
    this.scrubber?.pictures.close();
    this.scrubber = null;
  }

  private closeStandby(): void {
    this.standby?.reel.close();
    this.standby = null;
  }

  /** The pictures that come next are ready already, so playing again starts right away. */
  private keepReel(): boolean {
    const clip = getVideoClipAt(this.timeline, this.time);
    if (!this.reel?.isReady || !this.reel.canPlay || this.reel.clipId !== clip?.id || document.hidden || this.isDisposed) {
      return false;
    }
    this.standby = { reel: this.reel, time: this.time };
    this.reel = null;
    return true;
  }

  private closeReels(): void {
    this.layers.closeReels();
    this.reel?.close();
    this.nextReel?.close();
    this.reel = null;
    this.nextReel = null;
  }

  private readonly tick = (run: number, now: number): void => {
    if (run !== this.run || !this.sound) {
      return;
    }
    // What is heard now left the page a moment ago, most of all with Bluetooth
    const { outputLatency = 0 } = this.sound;
    const latency = outputLatency > 0 && outputLatency < LONGEST_DELAY ? outputLatency : 0;
    const seconds = this.startTime + Math.max(0, this.clock.read(this.sound.currentTime, now) - this.startedAt - latency);
    const length = getLength(this.timeline);
    if (toTicks(seconds) >= length) {
      this.setTime(length);
      this.pause();
      return;
    }
    this.time = Math.round(clamp(toTicks(seconds), 0, length));
    this.startSounds(run);
    const isNew = this.showPicture(now);
    const waitsForPicture = this.reel?.movesWithPictures === true;
    if (!waitsForPicture || isNew || now - this.toldAt >= LONGEST_STILL) {
      this.toldAt = now;
      this.handlers.onTime(this.time);
    }
    requestAnimationFrame((next) => this.tick(run, next / 1000));
  };

  /** Says whether there was a new one. */
  private showPicture(now: number): boolean {
    const clips = getVideoClips(this.timeline);
    const index = clips.findIndex((clip) => this.time >= clip.start && this.time < clip.start + clip.duration);
    const clip = clips[index];
    if (!clip) {
      this.showScene(undefined, null, now);
      return false;
    }
    if (this.reel?.clipId !== clip.id) {
      this.reel?.close();
      if (this.nextReel && !(this.nextReel.clipId === clip.id && this.nextReel.canPlay)) {
        this.nextReel.close();
        this.nextReel = null;
      }
      this.reel = this.nextReel ?? this.openReel(clip, this.time);
      this.nextReel = null;
    }
    const mediaTime = toSeconds(getMediaTime(clip, this.time));
    const picture = this.reel?.take(mediaTime, now);
    const photo = this.art.getPhoto(this.getMedia(clip.mediaId));
    // Before anything is drawn, or a transition would begin with one picture of only the new clip
    this.layers.play(this.timeline, clip, this.time, now);
    if (needsScene(this.timeline, clip, this.time, this.getMedia(clip.mediaId))) {
      const { current = null } = this.reel ?? {};
      // What is on the screen stays until the next picture is ready, instead of black
      if (photo || current || !this.reel || this.reel.isReady) {
        this.showScene(clip, photo ?? (current && fromCopy(current)), now);
      }
    } else if (picture) {
      this.painter.paintCopy(picture, clip.fit);
    } else if (!this.reel) {
      this.painter.clear();
    }
    if (this.reel && this.reel.getDelay(mediaTime) / getSpeedAt(clip, this.time) > MAX_DELAY) {
      this.reel.close();
      // It would be waiting for the decoder in front of this one
      this.nextReel?.close();
      this.nextReel = null;
      this.reel = this.openReel(clip, this.time);
    }
    this.watchDelay(clip, mediaTime, now);
    if (this.reel?.isStuck) {
      this.reopen(clip);
    }
    const next = clips[index + 1];
    const left = next ? toSeconds(next.start - this.time) : Infinity;
    const isStarting = this.reel?.loadsGently === true && toSeconds(this.time) - this.startTime < GENTLE_START && left > GENTLE_CLOSEST;
    if (next && !this.nextReel && left < CLIP_AHEAD && !isStarting) {
      this.nextReel = this.openReel(next, next.start);
    }
    this.prepareNext(now, Boolean(picture));
    return Boolean(picture);
  }

  /** Everything at once: the video, what's on top of it, looks and titles. */
  private showScene(clip: Clip | undefined, main: ScenePicture | null, now: number): void {
    if (!clip) {
      this.layers.play(this.timeline, clip, this.time, now);
    }
    const before = clip && getDissolve(this.timeline, clip)?.before;
    this.compose(this.timeline, clip, this.time, {
      main,
      tail: (before && this.art.getPhoto(this.getMedia(before.mediaId))) ?? this.layers.getPlayingTail(clip),
      getLayer: ({ id, mediaId }) => this.art.getPhoto(this.getMedia(mediaId)) ?? this.layers.getPlaying(id) ?? this.layers.getStill(id),
    });
  }

  private compose(timeline: Timeline, main: Clip | undefined, time: number, sources: Omit<SceneSources, 'getMedia'>): void {
    const items = buildScene(timeline, main, time, { ...sources, getMedia: this.getMedia }, this.art);
    if (items.length > 0) {
      // A video that comes in from black would only be black at the start, where everyone begins
      const isOpening = sources.isStill && time < (timeline.fadeIn ?? 0) / 2;
      this.painter.compose(items, isOpening ? 1 : getLight(timeline, time), time / 10_000);
    } else {
      this.painter.clear();
    }
  }

  private prepareNext(now: number, hasDrawn: boolean): void {
    const isGentle = this.reel?.loadsGently || this.nextReel?.loadsGently;
    if (isGentle && now - this.preparedAt < (hasDrawn ? GENTLE_WAIT : GENTLE_GAP)) {
      return;
    }
    this.preparedAt = now;
    this.nextReel?.prepare(isGentle ? 1 : undefined);
  }

  /** Changes to the lighter copy when pictures keep coming late, instead of letting the video stutter. */
  private watchDelay(clip: Clip, mediaTime: number, now: number): void {
    const { reel } = this;
    if (this.late.clipId !== clip.id) {
      this.late = { clipId: clip.id, seconds: 0, at: now };
    }
    const passed = now - this.late.at;
    this.late.at = now;
    if (!reel || passed > LONGEST_REFRESH || reel.getDelay(mediaTime) / getSpeedAt(clip, this.time) < SEEN_DELAY) {
      return;
    }
    this.late.seconds += passed;
    const media = this.getMedia(clip.mediaId);
    if (this.late.seconds > MOST_LATE && media && markHeavy(media)) {
      this.handlers.onHeavy(media.copy !== undefined);
      if (media.copy) {
        reel.close();
        this.nextReel?.close();
        this.nextReel = null;
        this.reel = this.openReel(clip, this.time);
      }
    }
  }

  /** iPads and iPhones can close a decoder while it plays. */
  private reopen(clip: Clip): void {
    const now = performance.now();
    if (this.reopened.count >= MAX_REOPENS || now - this.reopened.at < REOPEN_MS) {
      return;
    }
    this.reopened = { count: this.reopened.count + 1, at: now };
    this.reel?.close();
    this.reel = this.openReel(clip, this.time);
  }

  private startSounds(run: number): void {
    const until = this.time + toTicks(SOUND_AHEAD);
    this.timeline.clips
      .filter(
        (clip) =>
          !this.soundingClips.has(clip.id) &&
          clip.start < until &&
          clip.start + clip.duration + (clip.tail ?? 0) > this.time &&
          isAudible(this.timeline, clip),
      )
      .forEach((clip) => {
        this.soundingClips.add(clip.id);
        void this.playSound(clip, run);
      });
  }

  private async playSound(clip: Clip, run: number): Promise<void> {
    const audio = getSound(this.getMedia(clip.mediaId), clip);
    const { sound, output } = this;
    if (!audio || !sound || !output) {
      return;
    }
    const clipStart = toSeconds(clip.start);
    const offset = toSeconds(clip.offset);
    const from = Math.max(this.startTime, clipStart);
    const to = toSeconds(Math.min(clip.start + clip.duration + (clip.tail ?? 0), getLength(this.timeline)));
    /** Turns a time on the timeline into one on the sound's own clock. */
    const toClock = (time: number): number => this.startedAt + time - this.startTime;

    const points = getLevelPoints(this.timeline, clip);
    const level = isPlainLevel(points) ? null : sound.createGain();
    if (level) {
      level.connect(output);
      followLevels(level.gain, points, toTicks(from), toClock);
    }
    const volume = createClipVolume(sound, level ?? output, toClock(from), toClock(to));

    /** Sound at another speed is made here, and looks like it came from the file that way. */
    const readSlowOrFast = async function* () {
      for await (const { buffer, start } of readStretched(sound, audio, clip, from - clipStart, to - clipStart)) {
        yield { buffer, timestamp: offset + start };
      }
    };

    try {
      for await (const { buffer, timestamp } of changesSound(clip) ? readSlowOrFast() : new AudioBufferSink(audio).buffers(offset + from - clipStart, offset + to - clipStart)) {
        if (run !== this.run) {
          return;
        }
        const begins = toClock(clipStart + timestamp - offset);
        const plays = Math.max(begins, toClock(from), sound.currentTime);
        const skipped = plays - begins;
        const left = Math.min(buffer.duration - skipped, toClock(to) - plays);
        if (left > 0) {
          const source = sound.createBufferSource();
          source.buffer = buffer;
          source.connect(volume);
          source.start(plays, skipped, left);
        }
        while (run === this.run && begins - sound.currentTime > SOUND_AHEAD) {
          await wait(100);
        }
      }
    } catch {
      // The pictures still play
    }
  }

  /** What is shown while nothing plays, or null where there's no video. */
  private getStill(): { clip: Clip; video: InputVideoTrack; mediaTime: number } | null {
    // The very end belongs to no clip, so it shows the last picture
    const time = this.peeked?.time ?? Math.min(this.time, Math.max(0, getLength(this.timeline) - 1));
    const clip = this.peeked?.clip ?? getVideoClipAt(this.timeline, time);
    const { video, firstPicture = 0 } = (clip && this.getMedia(clip.mediaId)) ?? {};
    if (!clip || !video) {
      return null;
    }
    const mediaTime = Math.max(firstPicture, toSeconds(getMediaTime(clip, clip.start + clamp(time - clip.start, 0, clip.duration - 1))));
    return { clip, video, mediaTime };
  }

  /** A single tap goes right to the sharp picture. A finger that keeps moving gets smaller ones, right away. */
  private move(): void {
    const now = performance.now();
    const isMoving = this.isScrubbing || now - this.movedAt < MOVING_MS;
    this.movedAt = now;
    if (!isMoving) {
      this.redraw();
      return;
    }
    this.closeStandby();
    window.clearTimeout(this.exactTimer);
    this.exactTimer = window.setTimeout(() => {
      this.stopMoving();
      this.scrubber?.pictures.rest();
      this.redraw();
    }, MOVING_MS);

    const still = this.getStill();
    if (still) {
      const { clip, video, mediaTime } = still;
      this.closeReader();
      this.readAround(clip.mediaId, video, mediaTime);
    }
    if (!this.isScrubbing) {
      this.isScrubbing = true;
      this.handlers.onMovingChange(true);
      this.scrubbed = null;
      requestAnimationFrame(this.follow);
    }
  }

  private stopMoving(): void {
    if (this.isScrubbing) {
      this.isScrubbing = false;
      this.handlers.onMovingChange(false);
    }
  }

  private readAround(mediaId: string, video: InputVideoTrack, mediaTime: number): void {
    const copy = this.getMedia(mediaId)?.copy?.video;
    const track = copy ?? video;
    if (this.scrubber?.track !== track) {
      this.closeScrubber();
      this.scrubber = { track, mediaId, pictures: new Scrubber(track, this.decoders, this.painter, track === copy) };
    }
    this.scrubber.pictures.moveTo(mediaTime);
  }

  private readonly warmUp = (): void => {
    const still = this.getStill();
    if (!still || this.isPlaying || this.isScrubbing || this.isDisposed || document.hidden) {
      return;
    }
    // Otherwise the first caption, title or look would make the video stutter
    this.painter.prepareScene();
    this.readAround(still.clip.mediaId, still.video, still.mediaTime);
    const { time } = this;
    const { clip } = still;
    const canPlay = !this.peeked && time >= clip.start && time < clip.start + clip.duration;
    const getReady = () => {
      if (this.isPlaying || this.isScrubbing || this.time !== time || this.peeked) {
        return;
      }
      if (this.scrubber?.pictures.isReading) {
        this.scrubber.pictures.find();
      } else if (canPlay && !this.standby) {
        const reel = this.openReel(clip, time);
        this.standby = reel && { reel, time };
      } else if (!this.standby || this.standby.reel.isFull) {
        return;
      }
      this.standby?.reel.prepare();
      requestAnimationFrame(getReady);
    };
    requestAnimationFrame(getReady);
  };

  private readonly follow = (): void => {
    if (!this.isScrubbing) {
      return;
    }
    requestAnimationFrame(this.follow);
    const still = this.getStill();
    if (!still) {
      this.composeMoving(null);
      this.scrubbed = null;
      return;
    }
    const { clip, mediaTime } = still;
    const sharp = this.scrubber?.mediaId === clip.mediaId ? this.scrubber.pictures.find() : null;
    const cell = this.handlers.findCell(clip.mediaId, mediaTime);
    if (needsScene(this.timeline, clip, this.shownTime, this.getMedia(clip.mediaId))) {
      const isSharp = sharp && (!cell || sharp.distance <= cell.distance + SHARP_LEAD);
      this.composeMoving(isSharp ? fromCopy(sharp.picture) : cell && this.getCell(cell));
      this.scrubbed = null;
      return;
    }
    if (sharp && (!cell || sharp.distance <= cell.distance + SHARP_LEAD)) {
      if (this.scrubbed !== sharp.picture) {
        this.painter.paintCopy(sharp.picture, clip.fit);
        this.scrubbed = sharp.picture;
      }
      return;
    }
    const key = `${clip.id}:${cell?.index}`;
    if (cell && this.scrubbed !== key) {
      this.painter.paintCell(cell, clip.fit);
      this.scrubbed = key;
    }
  };

  /** The time that shows, which isn't the playhead while someone trims. */
  private get shownTime(): number {
    return this.peeked?.time ?? Math.min(this.time, Math.max(0, getLength(this.timeline) - 1));
  }

  private get shownClip(): Clip | undefined {
    return this.peeked?.clip ?? getVideoClipAt(this.timeline, this.shownTime);
  }

  private getCell({ bitmap, x, y, width, height }: StripCell): ScenePicture {
    const whole = this.art.getPicture(bitmap, bitmap.width, bitmap.height);
    // Half a pixel in, so the pictures beside it don't show at the edges
    return { ...whole, part: [(x + 0.5) / bitmap.width, (y + 0.5) / bitmap.height, (width - 1) / bitmap.width, (height - 1) / bitmap.height] };
  }

  /** A frame while a finger moves, from pictures that are ready. */
  private composeMoving(main: ScenePicture | null): void {
    const [time, clip] = [this.shownTime, this.shownClip];
    const photo = clip && this.art.getPhoto(this.getMedia(clip.mediaId));
    this.compose(this.timeline, clip, time, {
      isStill: true,
      main: photo ?? main,
      tail: null,
      getLayer: (layer) => {
        const cell = this.handlers.findCell(layer.mediaId, toSeconds(getMediaTime(layer, time)));
        return this.art.getPhoto(this.getMedia(layer.mediaId)) ?? (cell && this.getCell(cell));
      },
    });
  }

  /** Waits until the picture that stands still is up to date. */
  async whenDrawn(): Promise<void> {
    while (this.isDrawing) {
      await new Promise(requestAnimationFrame);
    }
  }

  private async drawStill(): Promise<void> {
    this.isDrawing = true;
    try {
      do {
        this.needsDrawing = false;
        await this.drawOnce();
      } while (this.needsDrawing);
    } finally {
      this.isDrawing = false;
    }
  }

  private async drawOnce(): Promise<void> {
    if (this.isPlaying || this.isDisposed) {
      return;
    }
    window.clearTimeout(this.warmTimer);
    this.closeStandby();
    this.scrubber?.pictures.rest();
    const wanted = this.getStill();
    if (!wanted) {
      await this.drawScene(null);
      return;
    }
    const { clip, video, mediaTime } = wanted;
    // Copies are as large as the canvas needs them
    const key = `${clip.mediaId}:${mediaTime}:${this.painter.getSize().width}`;
    // In steps, so pinching doesn't read the picture again every time
    const closeness = Math.max(1, getZoom(clip, this.shownTime)) * (clip.keep?.zoom ?? 1) * getViewZoom(getViewAt(clip, this.shownTime), SHAPE_RATIOS[this.timeline.shape]);
    const zoom = 2 ** Math.ceil(Math.log2(closeness));
    if (this.still?.key !== key || this.still.zoom < zoom || !this.painter.holds(this.still.copy)) {
      if (this.reader?.mediaId !== clip.mediaId) {
        this.closeReader();
        this.reader = { mediaId: clip.mediaId, stills: new StillReader(video, this.decoders, this.painter) };
      }
      const copy = await this.reader.stills.read(mediaTime, zoom).catch(() => null);
      if (!copy || this.isDisposed) {
        return;
      }
      if (this.still) {
        this.painter.release(this.still.copy);
      }
      this.still = { key, zoom, copy };
    }
    if (!this.isPlaying && !this.isScrubbing) {
      if (needsScene(this.timeline, clip, this.shownTime, this.getMedia(clip.mediaId))) {
        await this.drawScene(this.still.copy);
      } else {
        this.painter.paintCopy(this.still.copy, clip.fit);
      }
      this.warmTimer = window.setTimeout(this.warmUp, WARM_UP_MS);
    }
  }

  /** The exact frame, for when nothing moves. */
  private async drawScene(copy: PictureCopy | null): Promise<void> {
    const [time, clip] = [this.shownTime, this.shownClip];
    await this.layers.read(this.timeline, clip, time);
    if (this.isPlaying || this.isScrubbing || this.isDisposed || time !== this.shownTime) {
      return;
    }
    const photo = clip && this.art.getPhoto(this.getMedia(clip.mediaId));
    const before = clip && getDissolve(this.timeline, clip)?.before;
    this.compose(this.timeline, clip, time, {
      main: photo ?? (copy ? fromCopy(copy) : null),
      tail: (before && this.art.getPhoto(this.getMedia(before.mediaId))) ?? this.layers.getStillTail(clip),
      getLayer: ({ id, mediaId }) => this.art.getPhoto(this.getMedia(mediaId)) ?? this.layers.getStill(id),
      isStill: true,
    });
  }
}
