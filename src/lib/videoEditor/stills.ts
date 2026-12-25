import { sortBy } from 'lodash-es';
import { EncodedPacketSink, VideoSample, type EncodedPacket, type InputVideoTrack } from 'mediabunny';

/** Decoders hold a few pictures back. This many more always brings out the one that was asked for. */
const MAX_WAITING = 6;
/** Going on from the last picture is quicker than starting over, up to this many seconds. */
const NEAR = 0.7;
/** Some decoders return pictures out of order, so the wanted one gets this many more packets to come out. */
const MAX_BEYOND = 16;
/** Added to the times of each jump, in microseconds, to tell its pictures from leftovers. Longer than any video. */
const JUMP_GAP = 1e11;
const MAX_JUMPS = 1000;
/** Times that fall right between two pictures belong to the later one. */
const ROUNDING = 2e-6;

interface ReadyFrame {
  frame: VideoFrame;
  /** In microseconds, without the jump's own part. */
  time: number;
}

/**
 * Reads single pictures from one video. Its decoder stays open between them,
 * because opening one takes longer than reading a picture on phones.
 */
export class StillReader {
  private readonly packets: EncodedPacketSink;
  private decoder: VideoDecoder | null = null;
  private rotation: VideoSample['rotation'] = 0;
  private last: EncodedPacket | null = null;
  private taken = -Infinity;
  private frames: ReadyFrame[] = [];
  private jump = 0;
  private wake: (() => void) | null = null;
  private hasFailed = false;
  private isClosed = false;

  constructor(private readonly track: InputVideoTrack) {
    this.packets = new EncodedPacketSink(track);
  }

  /** The picture at a time, or with isQuick the closest one that can be read right away. */
  async read(wanted: number, isQuick: boolean): Promise<VideoSample | null> {
    const seconds = wanted + ROUNDING;
    const key = (await this.packets.getKeyPacket(seconds, { verifyKeyPackets: true })) ?? (await this.packets.getFirstPacket());
    const target = isQuick ? key : ((await this.packets.getPacket(seconds)) ?? key);
    if (!key || !target || this.isClosed) {
      return null;
    }
    const canGoOn =
      this.last !== null &&
      this.decoder?.state === 'configured' &&
      this.last.timestamp >= key.timestamp &&
      this.last.timestamp <= target.timestamp &&
      target.timestamp > this.taken + ROUNDING &&
      target.timestamp - this.last.timestamp < NEAR &&
      !this.frames.some(({ time }) => time > target.microsecondTimestamp);

    if (!canGoOn) {
      await this.start();
      this.last = null;
    }
    let beyond = 0;
    let packet: EncodedPacket | null = this.last ? await this.packets.getNextPacket(this.last) : key;
    while (packet && !this.isClosed && !this.hasFailed) {
      // Pictures from before the key frame need others that were skipped, and would stop the decoder
      if (packet.timestamp >= key.timestamp) {
        this.decoder?.decode(
          new EncodedVideoChunk({
            type: packet.type,
            timestamp: packet.microsecondTimestamp + this.jump * JUMP_GAP,
            data: packet.data,
          }),
        );
        await this.settle();
      }
      this.last = packet;
      beyond += packet.timestamp > target.timestamp ? 1 : 0;
      if (this.frames.some(({ time }) => time === target.microsecondTimestamp) || beyond > MAX_BEYOND) {
        break;
      }
      packet = await this.packets.getNextPacket(packet);
    }
    if (!packet && !this.hasFailed && !this.isClosed) {
      // The end of the file, where nothing comes after to bring out the last pictures
      await this.decoder?.flush().catch(() => undefined);
      this.last = null;
    }
    return this.take(target.microsecondTimestamp);
  }

  close(): void {
    this.isClosed = true;
    this.dropFrames();
    if (this.decoder && this.decoder.state !== 'closed') {
      this.decoder.close();
    }
    this.decoder = null;
    this.wake?.();
  }

  /** Jumps by giving the decoder a key frame, since starting it again is slow on phones. */
  private async start(): Promise<void> {
    this.dropFrames();
    this.jump = (this.jump % MAX_JUMPS) + 1;
    if (!this.decoder || this.decoder.state === 'closed') {
      const config = await this.track.getDecoderConfig();
      this.rotation = await this.track.getRotation();
      if (this.isClosed || !config) {
        return;
      }
      this.hasFailed = false;
      this.decoder = new VideoDecoder({
        output: (frame) => {
          const time = frame.timestamp - this.jump * JUMP_GAP;
          if (Math.abs(time) < JUMP_GAP / 2 && !this.isClosed) {
            this.frames.push({ frame, time });
          } else {
            frame.close();
          }
          this.wake?.();
        },
        error: () => {
          this.hasFailed = true;
          this.wake?.();
        },
      });
      this.decoder.configure({ ...config, optimizeForLatency: true });
    }
  }

  /** Waits until the decoder has room for more. */
  private async settle(): Promise<void> {
    while (this.decoder && this.decoder.decodeQueueSize >= MAX_WAITING && !this.hasFailed && !this.isClosed) {
      await new Promise<void>((resolve) => {
        const timer = window.setTimeout(resolve, 20);
        this.wake = () => {
          window.clearTimeout(timer);
          resolve();
        };
      });
      this.wake = null;
    }
  }

  /** The newest picture that isn't past the time. Older ones aren't needed anymore. */
  private take(time: number): VideoSample | null {
    const ready = sortBy(this.frames, 'time');
    const index = Math.max(0, ready.findLastIndex((item) => item.time <= time));
    const found = ready[index];
    if (!found) {
      return null;
    }
    ready.slice(0, index).forEach(({ frame }) => frame.close());
    this.frames = ready.slice(index + 1);
    this.taken = found.time / 1e6;
    return new VideoSample(found.frame, { rotation: this.rotation, timestamp: found.time / 1e6 });
  }

  private dropFrames(): void {
    this.frames.forEach(({ frame }) => frame.close());
    this.frames = [];
  }
}
