import { orderBy, sortBy } from 'lodash-es';
import { EncodedPacketSink, VideoSample, type EncodedPacket, type InputVideoTrack } from 'mediabunny';
import type { DecoderJob, DecoderLine, DecoderPool } from './decoders';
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
/** Backward, everything from one key frame to the next has to be read before the last of it can show. This many are kept of it, and of a second at most. */
const GROUP_PICTURES = 32;
const MOST_BACKWARD_A_SECOND = 40;
/** The next part of a clip that plays backwards is read when fewer pictures than this are left. */
const BACKWARD_AHEAD = 12;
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
  /** Backward: what was copied of the part that is read right now, and whether that has all of it. */
  private pile: PictureCopy[] = [];
  private isPileWhole = false;
  private shown: PictureCopy | null = null;
  private shownAt = -Infinity;
  private job: DecoderJob | null = null;
  private line: DecoderLine | null = null;
  private rotation: VideoSample['rotation'] = 0;
  private wake: (() => void) | null = null;
  private isRead = false;
  /** Its decoder was closed for something else before it had everything. */
  private isCut = false;
  private isClosed = false;

  constructor(
    public clipId: string,
    track: InputVideoTrack,
    from: number,
    to: number,
    private readonly decoders: DecoderPool,
    private readonly painter: Pick<Painter, 'copy' | 'release'>,
    /** Reads the small version, and how much faster than filmed it plays, which can be different at every second of the file. */
    private readonly options: { isCopy?: boolean; speed?: number | ((seconds: number) => number); /** From is later than to then. */ isBackward?: boolean; /** Its own for each clip that shows together with others. */ lane?: number } = {},
  ) {
    void (options.isBackward ? this.readBackward(track, from, to) : this.read(track, from, to))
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

  get loadsGently(): boolean {
    return this.line?.limits.loadsGently === true;
  }

  get movesWithPictures(): boolean {
    return this.line?.limits.movesWithPictures === true;
  }

  /** Has everything it can keep ready. */
  get isFull(): boolean {
    return this.queue.length >= READY_PICTURES || this.isDone;
  }

  /** Copies new pictures. Call it on every refresh of the screen, also while waiting for the clip's turn. */
  prepare(most = COPIES_PER_REFRESH): void {
    if (this.isClosed) {
      return;
    }
    if (this.options.isBackward) {
      this.pile.push(...this.copy(this.originals.splice(0, most)));
      if (this.isPileWhole && this.originals.length === 0) {
        this.queue.push(...orderBy(this.pile, 'timestamp', 'desc'));
        this.pile = [];
        this.isPileWhole = false;
      }
      this.wake?.();
      return;
    }
    const earliestInside = this.isRead ? Infinity : Math.min(Infinity, ...this.inside);
    this.originals = sortBy(this.originals, 'time');
    const isFull = this.originals.length >= (this.line?.limits.originals ?? Infinity);
    const inOrder = this.originals.filter(({ time }) => time * 1e6 < earliestInside).length;
    this.queue.push(...this.copy(this.originals.splice(0, Math.min(most, isFull ? Math.max(1, inOrder) : inOrder))));
    this.wake?.();
  }

  /** The picture for this moment of the file, only when it's a new one. Now is when the screen refreshes, in seconds. */
  take(time: number, now: number): PictureCopy | null {
    this.prepare();
    let hasMoved = false;
    while (this.queue.length > 1) {
      const [current, next] = this.queue;
      const duration = Math.abs(next.timestamp - current.timestamp);
      const stay = duration / this.getSpeed(current.timestamp);
      // Backward, a picture makes room for the next one at the moment it began
      const early = this.options.isBackward ? time - current.timestamp : next.timestamp - time;
      const isLate = early <= -duration * MAX_LATE;
      const isDue = !hasMoved && early <= duration * MAX_EARLY && now - this.shownAt >= stay * SHORTEST_STAY;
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

  /** The picture that shows right now. */
  get current(): PictureCopy | null {
    return this.shown;
  }

  /** How many seconds the pictures are late, when this device can't keep up. */
  getDelay(time: number): number {
    const newest = this.queue.at(-1);
    return this.isDone || !newest ? 0 : (time - newest.timestamp) * (this.options.isBackward ? -1 : 1);
  }

  close(): void {
    this.isClosed = true;
    this.job?.stop();
    this.originals.forEach(({ frame }) => frame.close());
    [...this.queue, ...this.pile].forEach((picture) => this.painter.release(picture));
    this.originals = [];
    this.queue = [];
    this.pile = [];
    this.wake?.();
  }

  private getSpeed(seconds: number): number {
    const { speed = 1 } = this.options;
    return typeof speed === 'number' ? speed : speed(seconds);
  }

  private get isDone(): boolean {
    return this.isRead && this.originals.length === 0 && this.pile.length === 0;
  }

  private copy(originals: Original[]): PictureCopy[] {
    return originals.map(({ frame, time }) => {
      const sample = new VideoSample(frame, { rotation: this.rotation, timestamp: time });
      const copy = this.painter.copy(sample, undefined, this.options.isCopy);
      sample.close();
      return copy;
    });
  }

  /** One part after another, from the last key frame to the first one it needs. */
  private async readBackward(track: InputVideoTrack, from: number, to: number): Promise<void> {
    const packets = new EncodedPacketSink(track);
    const [line, last] = await Promise.all([this.decoders.getLine(track, this.options.isCopy, this.options.lane), packets.getPacket(Math.max(0, to) + ROUNDING, { metadataOnly: true })]);
    this.rotation = await track.getRotation();
    if (!line) {
      return;
    }
    this.line = line;
    const lowest = last?.timestamp ?? 0;
    const endTurn = await line.takeTurn();
    try {
      let end = from + ROUNDING;
      let key = (await packets.getKeyPacket(end, { verifyKeyPackets: true })) ?? (await packets.getFirstPacket());
      while (key && !this.isClosed && !line.hasFailed) {
        const begin = Math.max(key.timestamp, lowest);
        await this.readGroup(line, packets, key, begin, end);
        end = key.timestamp;
        const before: EncodedPacket | null = end > lowest ? await packets.getKeyPacket(end - ROUNDING, { verifyKeyPackets: true }) : null;
        key = before && before.timestamp < end ? before : null;
      }
      this.isCut = line.hasFailed;
    } finally {
      endTurn();
    }
  }

  /** Every picture from begin until end, which isn't part of it. */
  private async readGroup(line: DecoderLine, packets: EncodedPacketSink, key: EncodedPacket, begin: number, end: number): Promise<void> {
    const gap = Math.max((end - begin) / GROUP_PICTURES, this.getSpeed(begin) / MOST_BACKWARD_A_SECOND) * 0.9;
    let kept = -Infinity;
    const job = line.start((frame, microseconds) => {
      const time = microseconds / 1e6;
      const isShown = time >= begin - ROUNDING && time < end - ROUNDING / 2;
      if (this.isClosed || !isShown || time - kept < gap) {
        frame.close();
      } else {
        kept = time;
        this.originals.push({ frame, time });
      }
    });
    this.job = job;
    let packet: EncodedPacket | null = key;
    let beyond = 0;
    while (packet && beyond < PACKETS_BEYOND && !this.isClosed && !line.hasFailed) {
      if (packet.timestamp >= key.timestamp) {
        job.feed(packet);
      }
      beyond += packet.timestamp >= end ? 1 : 0;
      await job.waitForRoom();
      await this.waitUntil(() => this.originals.length < line.limits.originals);
      packet = await packets.getNextPacket(packet);
    }
    await job.flush();
    this.isPileWhole = true;
    await this.waitUntil(() => !this.isPileWhole && this.queue.length < BACKWARD_AHEAD);
  }

  private async read(track: InputVideoTrack, from: number, to: number): Promise<void> {
    const packets = new EncodedPacketSink(track);
    const [line, first, key] = await Promise.all([
      this.decoders.getLine(track, this.options.isCopy, this.options.lane),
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
        await this.waitForSpace(line.limits.originals);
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

  private async waitForSpace(mostOriginals: number): Promise<void> {
    await this.waitUntil(() => this.queue.length + this.originals.length < READY_PICTURES && this.originals.length < mostOriginals);
  }

  private async waitUntil(isReady: () => boolean): Promise<void> {
    while (!this.isClosed && !isReady()) {
      await new Promise<void>((resolve) => {
        this.wake = resolve;
      });
    }
  }
}
