import { partition, sortBy } from 'lodash-es';
import { EncodedPacketSink, VideoSample, type EncodedPacket, type InputVideoTrack } from 'mediabunny';
import type { DecoderJob, DecoderLine, DecoderPool } from './decoders';
import { dropsOlder } from './limits';
import { protectStill } from './opening';

/** Going on from the last picture is quicker than starting over, up to this many seconds. */
const NEAR = 0.7;
/** Some decoders return pictures out of order, so the wanted one gets this many more packets to come out. */
const MAX_BEYOND = 16;
/** Times that fall right between two pictures belong to the later one. */
const ROUNDING = 2e-6;

interface ReadyFrame {
  frame: VideoFrame;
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

  constructor(
    private readonly track: InputVideoTrack,
    private readonly decoders: DecoderPool,
    private readonly isCopy = false,
  ) {
    this.packets = new EncodedPacketSink(track);
  }

  /** The picture at a time, in seconds. */
  read(wanted: number): Promise<VideoSample | null> {
    const still = this.readStill(wanted);
    protectStill(still);
    return still;
  }

  private async readStill(wanted: number): Promise<VideoSample | null> {
    const line = await this.decoders.getLine(this.track, this.isCopy);
    const endTurn = await line?.takeTurn();
    try {
      return line && !this.isClosed ? await this.readFrom(line, wanted + ROUNDING) : null;
    } finally {
      endTurn?.();
    }
  }

  private async readFrom(line: DecoderLine, seconds: number): Promise<VideoSample | null> {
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
    const rotation = await this.track.getRotation();
    const sample = this.take(target.microsecondTimestamp, rotation);
    if (line.limits.dropsExtra) {
      this.jump(line);
      this.last = null;
    }
    return sample;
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
        this.frames.push({ frame, time });
        this.dropOlder();
      }
    });
  }

  /** The newest picture that isn't past the time. Older ones aren't needed anymore. */
  private take(time: number, rotation: VideoSample['rotation']): VideoSample | null {
    const ready = sortBy(this.frames, 'time');
    const index = Math.max(0, ready.findLastIndex((item) => item.time <= time));
    const found = ready[index];
    if (!found) {
      return null;
    }
    ready.slice(0, index).forEach(({ frame }) => frame.close());
    this.frames = ready.slice(index + 1);
    this.taken = found.time / 1e6;
    return new VideoSample(found.frame, { rotation, timestamp: found.time / 1e6 });
  }

  /** Keeps the newest one up to the wanted picture, and what comes after. */
  private dropOlder(): void {
    if (!dropsOlder) {
      return;
    }
    const newest = Math.max(...this.frames.filter(({ time }) => time <= this.wanted).map(({ time }) => time));
    const [older, kept] = partition(this.frames, ({ time }) => time < newest);
    older.forEach(({ frame }) => frame.close());
    this.frames = kept;
  }

  private dropFrames(): void {
    this.frames.forEach(({ frame }) => frame.close());
    this.frames = [];
  }
}
