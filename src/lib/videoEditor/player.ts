import { clamp } from 'lodash-es';
import { AudioBufferSink, type VideoSample } from 'mediabunny';
import { SteadyClock } from './clock';
import type { OpenMedia } from './media';
import type { Painter } from './painter';
import { Reel } from './reel';
import { createClipVolume, createMix } from './sound';
import { StillReader } from './stills';
import { getLength, getTrack, getVideoClipAt, getVideoClips } from './timeline';
import { toSeconds, toTicks, type Clip, type Timeline } from './types';

/** Seconds of sound to have ready, and how early to open the next clip. */
const SOUND_AHEAD = 1.2;
const CLIP_AHEAD = 1.5;
const FIRST_FRAME_WAIT_MS = 2_000;
/** Later than this, skipping ahead beats catching up. */
const MAX_DELAY = 0.6;
/** While moving faster than this, a close picture now beats the exact one later. */
const QUICK_MS = 140;

interface PlayerHandlers {
  onTime: (time: number) => void;
  onPlayingChange: (isPlaying: boolean) => void;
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
  private startTime = 0;
  private reel: Reel | null = null;
  private nextReel: Reel | null = null;
  private soundingClips = new Set<string>();
  private reader: { mediaId: string; stills: StillReader } | null = null;
  private askedAt = 0;
  private exactTimer: number | undefined;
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
    this.timeline = timeline;
    this.setTime(this.time);
    this.redraw();
  }

  seek(time: number): void {
    this.pause();
    this.setTime(time);
    this.redraw(true);
  }

  /** Shows a moment of a clip without moving there, for trimming. */
  peek(clip: Clip | null, time = 0): void {
    this.peeked = clip && { clip, time };
    this.redraw(clip !== null);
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
    this.closeReels();
    this.output?.gain.setTargetAtTime(0, this.sound?.currentTime ?? 0, 0.01);
    const output = this.output;
    window.setTimeout(() => output?.disconnect(), 100);
    this.output = null;
    this.handlers.onPlayingChange(false);
    this.redraw();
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
    // Phones can only have a few decoders open at once
    this.closeReader();
    this.handlers.onPlayingChange(true);
    if (this.time >= length - toTicks(0.05)) {
      this.setTime(0);
    }

    // Made inside the tap, because phones don't allow sound otherwise
    this.sound ??= new AudioContext({ latencyHint: 'playback' });
    void this.sound.resume();
    this.output = this.sound.createGain();
    this.mix ??= createMix(this.sound);
    this.output.connect(this.mix);
    this.soundingClips.clear();

    const clip = getVideoClipAt(this.timeline, this.time);
    this.reel = clip ? this.openReel(clip, this.time) : null;
    const giveUpAt = performance.now() + FIRST_FRAME_WAIT_MS;
    while (this.reel && !this.reel.isReady && performance.now() < giveUpAt && run === this.run) {
      await wait(8);
    }
    if (run !== this.run) {
      return;
    }
    this.startTime = toSeconds(this.time);
    this.startedAt = this.sound.currentTime + 0.06;
    this.clock = new SteadyClock();
    this.tick(run);
  }

  redraw(isMoving = false): void {
    if (isMoving) {
      this.askedAt = performance.now();
    }
    if (this.isDrawing) {
      this.needsDrawing = true;
      return;
    }
    void this.drawStill();
  }

  dispose(): void {
    this.isDisposed = true;
    this.pause();
    document.removeEventListener('visibilitychange', this.handleHidden);
    window.clearTimeout(this.exactTimer);
    this.closeReader();
    this.still?.sample.close();
    this.still = null;
    void this.sound?.close().catch(() => undefined);
  }

  private readonly handleHidden = () => {
    if (document.hidden) {
      this.pause();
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
    return new Reel(clip.id, video, toSeconds(from), toSeconds(clip.offset + clip.duration));
  }

  private closeReader(): void {
    this.reader?.stills.close();
    this.reader = null;
  }

  private closeReels(): void {
    this.reel?.close();
    this.nextReel?.close();
    this.reel = null;
    this.nextReel = null;
  }

  private readonly tick = (run: number): void => {
    if (run !== this.run || !this.sound) {
      return;
    }
    // What is heard now left the page a moment ago, most of all with Bluetooth
    const latency = Math.min(this.sound.outputLatency || 0, 0.4);
    const seconds = this.startTime + Math.max(0, this.clock.read(this.sound.currentTime) - this.startedAt - latency);
    const length = getLength(this.timeline);
    if (toTicks(seconds) >= length) {
      this.setTime(length);
      this.pause();
      return;
    }
    this.setTime(toTicks(seconds));
    this.startSounds(run);
    this.showPicture();
    requestAnimationFrame(() => this.tick(run));
  };

  private showPicture(): void {
    const clips = getVideoClips(this.timeline);
    const index = clips.findIndex((clip) => this.time >= clip.start && this.time < clip.start + clip.duration);
    const clip = clips[index];
    if (!clip) {
      this.painter.clear();
      return;
    }
    if (this.reel?.clipId !== clip.id) {
      this.reel?.close();
      this.reel = this.nextReel?.clipId === clip.id ? this.nextReel : this.openReel(clip, this.time);
      this.nextReel = null;
      if (!this.reel) {
        this.painter.clear();
      }
    }
    const mediaTime = toSeconds(clip.offset + this.time - clip.start);
    const frame = this.reel?.take(mediaTime);
    if (frame) {
      this.painter.paint(frame, clip.fit);
    }
    if (this.reel && this.reel.getDelay(mediaTime) > MAX_DELAY) {
      this.reel.close();
      this.reel = this.openReel(clip, this.time);
    }
    const next = clips[index + 1];
    if (next && !this.nextReel && toSeconds(next.start - this.time) < CLIP_AHEAD) {
      this.nextReel = this.openReel(next, next.start);
    }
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
    // The very end belongs to no clip, so it shows the last picture
    const time = this.peeked?.time ?? Math.min(this.time, Math.max(0, getLength(this.timeline) - 1));
    const clip = this.peeked?.clip ?? getVideoClipAt(this.timeline, time);
    const { video, firstPicture = 0 } = (clip && this.getMedia(clip.mediaId)) ?? {};
    if (!clip || !video) {
      this.painter.clear();
      return;
    }
    const mediaTime = Math.max(firstPicture, toSeconds(clip.offset + clamp(time - clip.start, 0, clip.duration - 1)));
    window.clearTimeout(this.exactTimer);
    const isQuick = performance.now() - this.askedAt < QUICK_MS;
    const key = `${clip.mediaId}:${mediaTime}`;
    if (this.still?.key !== key) {
      if (this.reader?.mediaId !== clip.mediaId) {
        this.closeReader();
        this.reader = { mediaId: clip.mediaId, stills: new StillReader(video) };
      }
      const sample = await this.reader.stills.read(mediaTime, isQuick).catch(() => null);
      if (!sample || this.isDisposed) {
        sample?.close();
        return;
      }
      this.still?.sample.close();
      this.still = { key: isQuick ? '' : key, sample };
      if (isQuick) {
        this.exactTimer = window.setTimeout(() => this.redraw(), QUICK_MS);
      }
    }
    if (!this.isPlaying) {
      this.painter.paint(this.still.sample, clip.fit);
    }
  }
}
