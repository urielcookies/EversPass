import type { EncodedPacket, InputVideoTrack } from 'mediabunny';

/** Added to the times of each job, in microseconds, to tell their pictures apart. Longer than any video. */
const JOB_GAP = 1e11;
const MAX_JOBS = 1000;
/** Giving a decoder more than this at once makes phones miss refreshes of the screen. */
const MAX_INSIDE = 8;
/** Broken pictures never come out, so waiting for them has to end. */
const STUCK_MS = 400;
/** Phones can only have a few decoders open. */
const MAX_LINES = 2;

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
  private readonly decoder: VideoDecoder;
  private readonly jobs = new Map<number, OnFrame>();
  private lastJob = 0;
  private inside = 0;
  private lastOutputAt = 0;
  private wakes: (() => void)[] = [];
  private turn: Promise<void> = Promise.resolve();

  constructor(
    readonly key: string,
    config: VideoDecoderConfig,
  ) {
    this.decoder = new VideoDecoder({
      output: (frame) => {
        this.inside = Math.max(0, this.inside - 1);
        this.lastOutputAt = performance.now();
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
    return end;
  }

  start(onFrame: OnFrame): DecoderJob {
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
        this.decoder.decode(
          new EncodedVideoChunk({ type: packet.type, timestamp: packet.microsecondTimestamp + id * JOB_GAP, data: packet.data }),
        );
      },
      waitForRoom: async () => {
        while (isOn() && this.inside >= MAX_INSIDE) {
          if (performance.now() - this.lastOutputAt > STUCK_MS) {
            this.inside = 0;
            return;
          }
          await this.sleep();
        }
      },
      flush: async () => {
        if (isOn()) {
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
    this.wake();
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

const describe = ({ codec, codedWidth, codedHeight, description }: VideoDecoderConfig): string => {
  const bytes = !description
    ? []
    : ArrayBuffer.isView(description)
      ? new Uint8Array(description.buffer, description.byteOffset, description.byteLength)
      : new Uint8Array(description);
  return [codec, codedWidth, codedHeight, ...bytes].join();
};

/** Clips from the same camera share a decoder. */
export class DecoderPool {
  private lines: DecoderLine[] = [];
  private readonly configs = new WeakMap<InputVideoTrack, Promise<VideoDecoderConfig | null>>();

  async getLine(track: InputVideoTrack): Promise<DecoderLine | null> {
    const loading = this.configs.get(track) ?? track.getDecoderConfig();
    this.configs.set(track, loading);
    const config = await loading;
    if (!config) {
      return null;
    }
    this.lines = this.lines.filter(({ hasFailed }) => !hasFailed);
    const key = describe(config);
    const line = this.lines.find((item) => item.key === key) ?? new DecoderLine(key, config);
    // The one used last goes to the end, so the oldest closes first
    this.lines = [...this.lines.filter((item) => item !== line), line];
    this.lines.splice(0, Math.max(0, this.lines.length - MAX_LINES)).forEach((item) => item.close());
    return line;
  }

  close(): void {
    this.lines.forEach((line) => line.close());
    this.lines = [];
  }
}
