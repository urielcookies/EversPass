import { partition, sortBy } from 'lodash-es';
import { EncodedPacketSink, VideoSample, type EncodedPacket, type InputVideoTrack } from 'mediabunny';
import type { DecoderJob, DecoderLine, DecoderPool } from './decoders';
import { dropsOlder } from './limits';
import { protectStill } from './opening';
import type { Painter, PictureCopy } from './painter';

/** Going on from the last picture is quicker than starting over, up to this many seconds. */
const NEAR = 0.7;
/** Some decoders return pictures out of order, so the wanted one gets this many more packets to come out. */
const MAX_BEYOND = 16;
/** Times that fall right between two pictures belong to the later one. */
const ROUNDING = 2e-6;

interface ReadyFrame {
  frame: VideoFrame;
  /** Phones write the next pictures over this one, so the wanted one is copied as soon as it comes out. */
  copy?: PictureCopy;
  /** In microseconds. */
  time: number;
}

/** Reads single pictures from one video, exactly the ones asked for. */
export class StillReader {
  private readonly packets: EncodedPacketSink;
  private job: DecoderJob | null = null;
  private last: EncodedPacket | null = null;
  private taken = -Infinity;
  /** In microseconds. */
  private wanted = -Infinity;
  private frames: ReadyFrame[] = [];
  private isClosed = false;
  private rotation: VideoSample['rotation'] = 0;
  /** How much closer than usual the picture is wanted. */
  private zoom = 1;

  constructor(
    private readonly track: InputVideoTrack,
    private readonly decoders: DecoderPool,
    private readonly painter: Pick<Painter, 'copy' | 'release'>,
    private readonly isCopy = false,
    private readonly lane = 0,
  ) {
    this.packets = new EncodedPacketSink(track);
  }

  /** The picture at a time, in seconds. Release it when it isn't needed anymore. */
  read(wanted: number, zoom = 1): Promise<PictureCopy | null> {
    const still = this.readStill(wanted, zoom);
    protectStill(still);
    return still;
  }

  private async readStill(wanted: number, zoom: number): Promise<PictureCopy | null> {
    const line = await this.decoders.getLine(this.track, this.isCopy, this.lane);
    const endTurn = await line?.takeTurn();
    try {
      this.zoom = zoom;
      this.rotation = await this.track.getRotation();
      return line && !this.isClosed ? await this.readFrom(line, wanted + ROUNDING) : null;
    } finally {
      endTurn?.();
    }
  }

  private async readFrom(line: DecoderLine, seconds: number): Promise<PictureCopy | null> {
    const key = (await this.packets.getKeyPacket(seconds, { verifyKeyPackets: true })) ?? (await this.packets.getFirstPacket());
    const target = (await this.packets.getPacket(seconds)) ?? key;
    if (!key || !target || this.isClosed) {
      return null;
    }
    const canGoOn =
      this.last !== null &&
      this.job?.isLatest() === true &&
      this.last.timestamp >= key.timestamp &&
      this.last.timestamp <= target.timestamp &&
      target.timestamp > this.taken + ROUNDING &&
      target.timestamp - this.last.timestamp < NEAR &&
      !this.frames.some(({ time }) => time > target.microsecondTimestamp);

    if (!canGoOn) {
      this.jump(line);
      this.last = null;
    }
    const { job } = this;
    if (!job) {
      return null;
    }
    this.wanted = target.microsecondTimestamp;
    let beyond = 0;
    let packet: EncodedPacket | null = this.last ? await this.packets.getNextPacket(this.last) : key;
    while (packet && !this.isClosed && !line.hasFailed) {
      // Pictures from before the key frame need others that were skipped, and would stop the decoder
      if (packet.timestamp >= key.timestamp) {
        job.feed(packet);
        await job.waitForRoom();
      }
      this.last = packet;
      beyond += packet.timestamp > target.timestamp ? 1 : 0;
      if (this.frames.some(({ time }) => time === target.microsecondTimestamp) || beyond > MAX_BEYOND) {
        break;
      }
      packet = await this.packets.getNextPacket(packet);
    }
    const isMissing = !this.frames.some(({ time }) => time === target.microsecondTimestamp);
    if ((!packet || isMissing) && !this.isClosed) {
      // The end of the file, where nothing comes after to bring out the last pictures. A busy decoder can be late too
      await job.flush();
      this.last = null;
    }
    const picture = this.take(target.microsecondTimestamp);
    if (line.limits.dropsExtra) {
      this.jump(line);
      this.last = null;
    }
    return picture;
  }

  close(): void {
    this.isClosed = true;
    this.job?.stop();
    this.dropFrames();
  }

  private jump(line: DecoderLine): void {
    this.job?.stop();
    this.dropFrames();
    this.job = line.start((frame, time) => {
      if (this.isClosed) {
        frame.close();
      } else {
        this.frames.push({ frame, time, ...(time === this.wanted && { copy: this.copy(frame, time) }) });
        this.dropOlder();
      }
    });
  }

  /** The newest picture that isn't past the time. Older ones aren't needed anymore. */
  private take(time: number): PictureCopy | null {
    const ready = sortBy(this.frames, 'time');
    const index = Math.max(0, ready.findLastIndex((item) => item.time <= time));
    const found = ready[index];
    if (!found) {
      return null;
    }
    ready.slice(0, index).forEach((item) => this.drop(item));
    this.frames = ready.slice(index + 1);
    this.taken = found.time / 1e6;
    const copy = found.copy ?? this.copy(found.frame, found.time);
    found.frame.close();
    return copy;
  }

  private copy(frame: VideoFrame, time: number): PictureCopy {
    const sample = new VideoSample(frame.clone(), { rotation: this.rotation, timestamp: time / 1e6 });
    try {
      return this.painter.copy(sample, undefined, this.isCopy, this.zoom);
    } finally {
      sample.close();
    }
  }

  private drop({ frame, copy }: ReadyFrame): void {
    frame.close();
    if (copy) {
      this.painter.release(copy);
    }
  }

  /** Keeps the newest one up to the wanted picture, and what comes after. */
  private dropOlder(): void {
    if (!dropsOlder) {
      return;
    }
    const newest = Math.max(...this.frames.filter(({ time }) => time <= this.wanted).map(({ time }) => time));
    const [older, kept] = partition(this.frames, ({ time }) => time < newest);
    older.forEach((item) => this.drop(item));
    this.frames = kept;
  }

  private dropFrames(): void {
    this.frames.forEach((item) => this.drop(item));
    this.frames = [];
  }
}
