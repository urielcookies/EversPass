import { clamp } from 'lodash-es';
import { AudioBufferSink, type InputVideoTrack, type VideoSample } from 'mediabunny';
import { SteadyClock } from './clock';
import { DecoderPool } from './decoders';
import type { OpenMedia } from './media';
import type { Painter } from './painter';
import { Reel } from './reel';
import { Scrubber } from './scrubber';
import type { StripCell } from './strips';
import { createClipVolume, createMix } from './sound';
import { StillReader } from './stills';
import { getLength, getTrack, getVideoClipAt, getVideoClips } from './timeline';
import { toSeconds, toTicks, type Clip, type Timeline } from './types';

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

interface PlayerHandlers {
  onTime: (time: number) => void;
  onPlayingChange: (isPlaying: boolean) => void;
  /** A finger began or stopped sliding through the video. */
  onMovingChange: (isMoving: boolean) => void;
  /** A small picture that is ready for a moment of a file, in seconds. */
  findCell: (mediaId: string, seconds: number) => StripCell | null;
}

const wait = (ms: number): Promise<void> => new Promise((resolve) => window.setTimeout(resolve, ms));

/** Plays a timeline. The sound keeps the time, and pictures follow it. */
export class Player {
  private timeline: Timeline;
  private time = 0;
  private isPlaying = false;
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
  private soundingClips = new Set<string>();
  private reader: { mediaId: string; stills: StillReader } | null = null;
  private scrubber: { track: InputVideoTrack; mediaId: string; pictures: Scrubber } | null = null;
  private isScrubbing = false;
  /** What the finger sees right now, so nothing is drawn twice. */
  private scrubbed: unknown = null;
  private movedAt = 0;
  private exactTimer: number | undefined;
  private warmTimer: number | undefined;
  private still: { key: string; sample: VideoSample } | null = null;
  private peeked: { clip: Clip; time: number } | null = null;
  private isDrawing = false;
  private needsDrawing = false;
  private isDisposed = false;

  constructor(
    private readonly painter: Painter,
    private readonly getMedia: (id: string) => OpenMedia | undefined,
    timeline: Timeline,
    private readonly handlers: PlayerHandlers,
  ) {
    this.timeline = timeline;
    document.addEventListener('visibilitychange', this.handleHidden);
  }

  getTime(): number {
    return this.time;
  }

  setTimeline(timeline: Timeline): void {
    if (timeline === this.timeline) {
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

  toggle(): void {
    if (this.isPlaying) {
      this.pause();
    } else {
      void this.play();
    }
  }

  pause(): void {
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
    void this.sound.resume();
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
    this.decoders.dispose();
    this.still?.sample.close();
    this.still = null;
    void this.sound?.close().catch(() => undefined);
  }

  private readonly handleHidden = () => {
    if (document.hidden) {
      this.pause();
      this.closeReader();
      this.closeScrubber();
      this.closeStandby();
      // Other apps can need the decoders
      this.decoders.close();
    }
  };

  private setTime(time: number): void {
    this.time = Math.round(clamp(time, 0, getLength(this.timeline)));
    this.handlers.onTime(this.time);
  }

  private openReel(clip: Clip, time: number): Reel | null {
    const video = this.getMedia(clip.mediaId)?.video;
    if (!video) {
      return null;
    }
    const from = clip.offset + Math.max(0, time - clip.start);
    return new Reel(clip.id, video, toSeconds(from), toSeconds(clip.offset + clip.duration), this.decoders, this.painter);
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
      this.painter.clear();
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
      if (!this.reel) {
        this.painter.clear();
      }
    }
    const mediaTime = toSeconds(clip.offset + this.time - clip.start);
    const picture = this.reel?.take(mediaTime, now);
    if (picture) {
      this.painter.paintCopy(picture, clip.fit);
    }
    if (this.reel && this.reel.getDelay(mediaTime) > MAX_DELAY) {
      this.reel.close();
      // It would be waiting for the decoder in front of this one
      this.nextReel?.close();
      this.nextReel = null;
      this.reel = this.openReel(clip, this.time);
    }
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

  private prepareNext(now: number, hasDrawn: boolean): void {
    const isGentle = this.reel?.loadsGently || this.nextReel?.loadsGently;
    if (isGentle && now - this.preparedAt < (hasDrawn ? GENTLE_WAIT : GENTLE_GAP)) {
      return;
    }
    this.preparedAt = now;
    this.nextReel?.prepare(isGentle ? 1 : undefined);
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
          clip.start + clip.duration > this.time &&
          !getTrack(this.timeline, clip.trackId)?.isMuted,
      )
      .forEach((clip) => {
        this.soundingClips.add(clip.id);
        void this.playSound(clip, run);
      });
  }

  private async playSound(clip: Clip, run: number): Promise<void> {
    const audio = this.getMedia(clip.mediaId)?.audio;
    const { sound, output } = this;
    if (!audio || !sound || !output) {
      return;
    }
    const clipStart = toSeconds(clip.start);
    const offset = toSeconds(clip.offset);
    const from = Math.max(this.startTime, clipStart);
    const to = toSeconds(Math.min(clip.start + clip.duration, getLength(this.timeline)));
    /** Turns a time on the timeline into one on the sound's own clock. */
    const toClock = (time: number): number => this.startedAt + time - this.startTime;

    const volume = createClipVolume(sound, output, toClock(from), toClock(to));

    try {
      for await (const { buffer, timestamp } of new AudioBufferSink(audio).buffers(offset + from - clipStart, offset + to - clipStart)) {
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
    const mediaTime = Math.max(firstPicture, toSeconds(clip.offset + clamp(time - clip.start, 0, clip.duration - 1)));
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
      this.painter.clear();
      this.scrubbed = null;
      return;
    }
    const { clip, mediaTime } = still;
    const sharp = this.scrubber?.mediaId === clip.mediaId ? this.scrubber.pictures.find() : null;
    const cell = this.handlers.findCell(clip.mediaId, mediaTime);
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
      this.painter.clear();
      return;
    }
    const { clip, video, mediaTime } = wanted;
    const key = `${clip.mediaId}:${mediaTime}`;
    if (this.still?.key !== key) {
      if (this.reader?.mediaId !== clip.mediaId) {
        this.closeReader();
        this.reader = { mediaId: clip.mediaId, stills: new StillReader(video, this.decoders) };
      }
      const sample = await this.reader.stills.read(mediaTime).catch(() => null);
      if (!sample || this.isDisposed) {
        sample?.close();
        return;
      }
      this.still?.sample.close();
      this.still = { key, sample };
    }
    if (!this.isPlaying && !this.isScrubbing) {
      this.painter.paint(this.still.sample, clip.fit);
      this.warmTimer = window.setTimeout(this.warmUp, WARM_UP_MS);
    }
  }
}
