import { sortBy } from 'lodash-es';
import { EncodedPacketSink, VideoSample, type InputVideoTrack } from 'mediabunny';
import type { DecoderJob, DecoderLine, DecoderPool } from './decoders';
import { MAX_ORIGINALS } from './limits';
import type { Painter, PictureCopy } from './painter';

/** Enough to finish one clip early, and begin the next on the same decoder before it's needed. */
const READY_PICTURES = 20;
/** Copying several at once makes phones miss a refresh of the screen. */
const COPIES_PER_REFRESH = 2;
/** Pictures can be stored out of order, so reading goes on a little past the end, until the last ones are out. */
const PACKETS_BEYOND = 6;
const MOST_BEYOND = 16;
/** A picture stays at least this much of its time, and can come this much early, so the rhythm stays even. */
const SHORTEST_STAY = 0.8;
const MAX_EARLY = 0.25;
const MAX_LATE = 0.5;
/** Screens that refresh faster than 60 times a second can keep a video's exact rhythm. In seconds. */
const FAST_REFRESH = 0.012;
const SHORTEST_REFRESH = 0.002;
/** One odd refresh says nothing about the screen. */
const SURE_COUNT = 12;
/** Times that fall right between two pictures belong to the later one. */
const ROUNDING = 2e-6;

interface Original {
  frame: VideoFrame;
  /** Seconds into the file. */
  time: number;
}

/** Reads one clip's pictures a little ahead of when they are needed. */
export class Reel {
  private originals: Original[] = [];
  /** Pictures still inside the decoder, which can return them out of order. */
  private readonly inside = new Set<number>();
  private queue: PictureCopy[] = [];
  private shown: PictureCopy | null = null;
  private shownAt = -Infinity;
  private takenAt = -Infinity;
  /** How often the screen refreshes, and how many times in a row that was fast. */
  private refresh = Infinity;
  private fastCount = 0;
  private job: DecoderJob | null = null;
  private line: DecoderLine | null = null;
  private rotation: VideoSample['rotation'] = 0;
  private wake: (() => void) | null = null;
  private isRead = false;
  /** Its decoder was closed for something else before it had everything. */
  private isCut = false;
  private isClosed = false;

  constructor(
    readonly clipId: string,
    track: InputVideoTrack,
    from: number,
    to: number,
    private readonly decoders: DecoderPool,
    private readonly painter: Pick<Painter, 'copy' | 'release'>,
  ) {
    void this.read(track, from, to)
      // The rest of this clip can't be read. Its last picture stays until the next clip
      .catch(() => undefined)
      .finally(() => {
        this.isRead = true;
      });
  }

  get canPlay(): boolean {
    return !this.isCut && (this.isRead || !this.line?.hasFailed);
  }

  /** Shows its last picture already, with more that never came. */
  get isStuck(): boolean {
    return !this.canPlay && this.queue.length <= 1 && this.originals.length === 0;
  }

  get isReady(): boolean {
    return this.queue.length > 1 || this.isDone;
  }

  /** Has everything it can keep ready. */
  get isFull(): boolean {
    return this.queue.length >= READY_PICTURES || this.isDone;
  }

  /** Copies new pictures. Call it on every refresh of the screen, also while waiting for the clip's turn. */
  prepare(): void {
    if (this.isClosed) {
      return;
    }
    const earliestInside = this.isRead ? Infinity : Math.min(Infinity, ...this.inside);
    this.originals = sortBy(this.originals, 'time');
    const isFull = this.originals.length >= MAX_ORIGINALS;
    const inOrder = this.originals.filter(({ time }) => time * 1e6 < earliestInside).length;
    this.originals.splice(0, Math.min(COPIES_PER_REFRESH, isFull ? Math.max(1, inOrder) : inOrder)).forEach(({ frame, time }) => {
      const sample = new VideoSample(frame, { rotation: this.rotation, timestamp: time });
      this.queue.push(this.painter.copy(sample));
      sample.close();
    });
    this.wake?.();
  }

  /** The picture for this moment of the file, only when it's a new one. Now is when the screen refreshes, in seconds. */
  take(time: number, now: number): PictureCopy | null {
    this.prepare();
    const passed = now - this.takenAt;
    this.takenAt = now;
    if (passed > SHORTEST_REFRESH && passed < FAST_REFRESH) {
      this.fastCount += 1;
      this.refresh = this.fastCount === 1 ? passed : this.refresh + (passed - this.refresh) / Math.min(this.fastCount, 20);
    } else if (passed >= FAST_REFRESH) {
      this.fastCount = Math.max(0, this.fastCount - 4);
    }
    const isFast = this.fastCount >= SURE_COUNT;
    let hasMoved = false;
    while (this.queue.length > 1) {
      const [current, next] = this.queue;
      const duration = next.timestamp - current.timestamp;
      const early = next.timestamp - time;
      const isLate = early <= -duration * MAX_LATE;
      const mostEarly = isFast ? this.refresh / 2 : duration * MAX_EARLY;
      const shortestStay = isFast ? duration - this.refresh * 1.5 : duration * SHORTEST_STAY;
      const isDue = !hasMoved && early <= mostEarly && now - this.shownAt >= shortestStay;
      if (!isLate && !isDue) {
        break;
      }
      this.queue.shift();
      this.painter.release(current);
      hasMoved = true;
    }
    const [picture] = this.queue;
    if (!picture || picture === this.shown) {
      return null;
    }
    this.shown = picture;
    this.shownAt = now;
    return picture;
  }

  /** How many seconds the pictures are late, when this device can't keep up. */
  getDelay(time: number): number {
    const newest = this.queue.at(-1);
    return this.isDone || !newest ? 0 : time - newest.timestamp;
  }

  close(): void {
    this.isClosed = true;
    this.job?.stop();
    this.originals.forEach(({ frame }) => frame.close());
    this.queue.forEach((picture) => this.painter.release(picture));
    this.originals = [];
    this.queue = [];
    this.wake?.();
  }

  private get isDone(): boolean {
    return this.isRead && this.originals.length === 0;
  }

  private async read(track: InputVideoTrack, from: number, to: number): Promise<void> {
    const packets = new EncodedPacketSink(track);
    const [line, first, key] = await Promise.all([
      this.decoders.getLine(track),
      packets.getPacket(from + ROUNDING, { metadataOnly: true }),
      packets.getKeyPacket(from + ROUNDING, { verifyKeyPackets: true }),
    ]);
    this.rotation = await track.getRotation();
    let packet = key ?? (await packets.getFirstPacket());
    if (!line || !packet) {
      return;
    }
    this.line = line;
    const begin = packet.timestamp;
    const firstTime = first?.microsecondTimestamp ?? packet.microsecondTimestamp;
    const lastTime = Math.round(to * 1e6);

    const endTurn = await line.takeTurn();
    if (this.isClosed) {
      endTurn();
      return;
    }
    const isShown = (time: number): boolean => time === firstTime || (time > firstTime && time < lastTime);
    const job = line.start((frame, microseconds) => {
      this.inside.delete(microseconds);
      if (this.isClosed || !isShown(microseconds)) {
        frame.close();
      } else {
        this.originals.push({ frame, time: microseconds / 1e6 });
      }
    });
    this.job = job;

    try {
      let beyond = 0;
      while (packet && beyond < (this.inside.size > 0 ? MOST_BEYOND : PACKETS_BEYOND) && !this.isClosed && !line.hasFailed) {
        // Pictures from before the key frame need others that were skipped, and would stop the decoder
        if (packet.timestamp >= begin) {
          if (isShown(packet.microsecondTimestamp)) {
            this.inside.add(packet.microsecondTimestamp);
          }
          job.feed(packet);
        }
        beyond += packet.timestamp >= to ? 1 : 0;
        await job.waitForRoom();
        await this.waitForSpace();
        packet = await packets.getNextPacket(packet);
      }
      this.isCut = line.hasFailed;
      if (!packet) {
        await job.flush();
      }
    } finally {
      endTurn();
    }
  }

  private async waitForSpace(): Promise<void> {
    while (!this.isClosed && (this.queue.length + this.originals.length >= READY_PICTURES || this.originals.length >= MAX_ORIGINALS)) {
      await new Promise<void>((resolve) => {
        this.wake = resolve;
      });
    }
  }
}
