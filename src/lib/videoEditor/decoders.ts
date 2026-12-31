import { sumBy } from 'lodash-es';
import type { EncodedPacket, InputVideoTrack } from 'mediabunny';
import { findLimits, LARGEST_SHARED, needsEmptyDecoder, type DecoderLimits } from './limits';
import { countLent, onDecoderLent, takeOpening, waitForReturn } from './opening';

/** Added to the times of each job, in microseconds, to tell their pictures apart. Longer than any video. */
const JOB_GAP = 1e11;
const MAX_JOBS = 1000;
/** Broken pictures never come out, so waiting for them has to end. */
const STUCK_MS = 400;
/** Phones can only have a few decoders open, and some tablets only two. */
const MAX_OPEN = 2;
/** Another clip is about to play, so a decoder that is still busy closes after this long. */
const LONGEST_BUSY_MS = 3_000;

type OnFrame = (frame: VideoFrame, microseconds: number) => void;

/** One stretch of video going through a decoder. */
export interface DecoderJob {
  feed: (packet: EncodedPacket) => void;
  /** Waits until the decoder has room for more. */
  waitForRoom: () => Promise<void>;
  /** Brings out the last pictures. The next job then has to begin with a key frame, which they all do. */
  flush: () => Promise<void>;
  /** Whether nothing else used the decoder since, so it can go on without a key frame. */
  isLatest: () => boolean;
  stop: () => void;
}

/** A decoder that stays open and takes one clip after another, since opening one freezes phones for a moment. */
export class DecoderLine {
  hasFailed = false;
  readonly limits: DecoderLimits;
  private readonly decoder: VideoDecoder;
  private readonly jobs = new Map<number, OnFrame>();
  private lastJob = 0;
  private inside = 0;
  private lastOutputAt = 0;
  private wakes: (() => void)[] = [];
  private turn: Promise<void> = Promise.resolve();
  private hasOpened = false;
  private isFed = false;
  private readonly needsEmpty: boolean;
  private hasLeftovers = false;
  private endOpening: (() => void) | null = null;

  constructor(
    readonly key: string,
    config: VideoDecoderConfig,
    readonly size: number,
  ) {
    this.limits = findLimits(getPixels(config));
    this.needsEmpty = needsEmptyDecoder(config.codec);
    this.decoder = new VideoDecoder({
      output: (frame) => {
        this.inside = Math.max(0, this.inside - 1);
        this.lastOutputAt = performance.now();
        this.finishOpening();
        const job = Math.round(frame.timestamp / JOB_GAP);
        const onFrame = this.jobs.get(job);
        if (onFrame) {
          onFrame(frame, frame.timestamp - job * JOB_GAP);
        } else {
          frame.close();
        }
        this.wake();
      },
      error: () => {
        this.hasFailed = true;
        this.finishOpening();
        this.wake();
      },
    });
    this.decoder.configure({ ...config, optimizeForLatency: true });
  }

  /** Clips on the same decoder go one after another. Call what this gives back when the next one can begin. */
  async takeTurn(): Promise<() => void> {
    const before = this.turn;
    let end = () => {};
    this.turn = new Promise<void>((resolve) => {
      end = resolve;
    });
    await before;
    // Browsers only open it when the first packet goes in, which is what comes next
    if (this.size > 0 && !this.hasOpened && !this.hasFailed) {
      this.hasOpened = true;
      this.endOpening = await takeOpening();
      if (this.hasFailed) {
        this.finishOpening();
      }
    }
    return () => {
      // Cancelled before anything went in, so the next one doesn't have to wait
      if (!this.isFed) {
        this.finishOpening();
        this.hasOpened = false;
      }
      end();
    };
  }

  async waitForIdle(): Promise<void> {
    let timer: number | undefined;
    const giveUp = new Promise<void>((resolve) => {
      timer = window.setTimeout(resolve, LONGEST_BUSY_MS);
    });
    await Promise.race([this.turn, giveUp]);
    window.clearTimeout(timer);
  }

  start(onFrame: OnFrame): DecoderJob {
    if (this.needsEmpty && this.hasLeftovers && this.decoder.state === 'configured') {
      // What comes next waits in the decoder's own line until this is done
      this.hasLeftovers = false;
      void this.decoder.flush().catch(() => undefined);
    }
    this.lastJob = (this.lastJob % MAX_JOBS) + 1;
    const id = this.lastJob;
    this.jobs.set(id, onFrame);
    const isOn = () => this.jobs.get(id) === onFrame && !this.hasFailed && this.decoder.state === 'configured';

    return {
      feed: (packet) => {
        if (!isOn()) {
          return;
        }
        if (this.inside === 0) {
          this.lastOutputAt = performance.now();
        }
        this.inside += 1;
        this.isFed = true;
        this.hasLeftovers = true;
        this.decoder.decode(
          new EncodedVideoChunk({ type: packet.type, timestamp: packet.microsecondTimestamp + id * JOB_GAP, data: packet.data }),
        );
      },
      waitForRoom: async () => {
        while (isOn() && this.inside >= this.limits.inside) {
          if (performance.now() - this.lastOutputAt > STUCK_MS) {
            this.inside = 0;
            return;
          }
          await this.sleep();
        }
      },
      flush: async () => {
        if (isOn()) {
          this.hasLeftovers = false;
          await this.decoder.flush().catch(() => undefined);
          this.inside = 0;
        }
      },
      isLatest: () => isOn() && this.lastJob === id,
      stop: () => {
        this.jobs.delete(id);
        this.wake();
      },
    };
  }

  close(): void {
    this.jobs.clear();
    if (this.decoder.state !== 'closed') {
      this.decoder.close();
    }
    this.hasFailed = true;
    this.finishOpening();
    this.wake();
  }

  private finishOpening(): void {
    this.endOpening?.();
    this.endOpening = null;
  }

  private sleep(): Promise<void> {
    return new Promise((resolve) => {
      const timer = window.setTimeout(resolve, 50);
      this.wakes.push(() => {
        window.clearTimeout(timer);
        resolve();
      });
    });
  }

  private wake(): void {
    this.wakes.splice(0).forEach((resolve) => resolve());
  }
}

export const describeConfig = ({ codec, codedWidth, codedHeight, description }: VideoDecoderConfig): string => {
  const bytes = !description
    ? []
    : ArrayBuffer.isView(description)
      ? new Uint8Array(description.buffer, description.byteOffset, description.byteLength)
      : new Uint8Array(description);
  return [codec, codedWidth, codedHeight, ...bytes].join();
};

const getPixels = ({ codedWidth = 0, codedHeight = 0 }: VideoDecoderConfig): number => codedWidth * codedHeight;

/** How many decoders a video counts as. One in 8K takes everything some devices have. */
export const getDecoderSize = (config: VideoDecoderConfig): number => (getPixels(config) > LARGEST_SHARED ? MAX_OPEN : 1);

const getCopyConfig = async (track: InputVideoTrack): Promise<VideoDecoderConfig | null> => {
  const config = await track.getDecoderConfig();
  if (!config) {
    return null;
  }
  const software: VideoDecoderConfig = { ...config, hardwareAcceleration: 'prefer-software' };
  const { supported } = await VideoDecoder.isConfigSupported(software).catch(() => ({ supported: false }));
  return supported ? software : config;
};

/** Clips from the same camera share a decoder. */
export class DecoderPool {
  /** The one used last is at the end. */
  private lines: DecoderLine[] = [];
  private isDisposed = false;
  private readonly configs = new WeakMap<InputVideoTrack, Promise<VideoDecoderConfig | null>>();
  private readonly lightConfigs = new WeakMap<InputVideoTrack, Promise<VideoDecoderConfig | null>>();
  private readonly stopLending = onDecoderLent(() => this.makeRoom());

  /**
   * Small copies are read without the device's own decoder, so they don't take one from anything else.
   * Clips that show at the same time need a lane each, because clips on the same decoder wait for each other.
   */
  async getLine(track: InputVideoTrack, isCopy = false, lane = 0): Promise<DecoderLine | null> {
    const isLight = isCopy || lane > 0;
    const configs = isLight ? this.lightConfigs : this.configs;
    const loading = configs.get(track) ?? (isLight ? getCopyConfig(track) : track.getDecoderConfig());
    configs.set(track, loading);
    const config = await loading;
    if (!config) {
      return null;
    }
    const key = `${lane}:${describeConfig(config)}`;
    const size = config.hardwareAcceleration === 'prefer-software' ? 0 : getDecoderSize(config);
    while (!this.isDisposed) {
      this.lines = this.lines.filter(({ hasFailed }) => !hasFailed);
      const line = this.lines.find((item) => item.key === key);
      if (line || this.used + size <= MAX_OPEN - countLent()) {
        const next = line ?? new DecoderLine(key, config, size);
        this.lines = [...this.lines.filter((item) => item !== next), next];
        return next;
      }
      const oldest = this.lines.find((item) => item.size > 0);
      if (countLent() > 0) {
        await waitForReturn();
      } else if (oldest) {
        await oldest.waitForIdle();
        oldest.close();
      }
    }
    return null;
  }

  close(): void {
    this.lines.forEach((line) => line.close());
    this.lines = [];
  }

  dispose(): void {
    this.isDisposed = true;
    this.stopLending();
    this.close();
  }

  private get used(): number {
    return sumBy(this.lines, 'size');
  }

  private makeRoom(): void {
    const most = Math.max(0, MAX_OPEN - countLent());
    while (this.used > most) {
      const oldest = this.lines.find(({ size }) => size > 0);
      oldest?.close();
      this.lines = this.lines.filter((line) => line !== oldest);
    }
  }
}
