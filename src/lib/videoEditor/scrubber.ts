import { minBy, sortBy } from 'lodash-es';
import { EncodedPacketSink, VideoSample, type EncodedPacket, type InputVideoTrack } from 'mediabunny';
import type { DecoderJob, DecoderPool } from './decoders';
import type { Painter, PictureCopy } from './painter';

/** Small pictures are enough while something moves. The sharp one comes when it stops. */
const LONGEST_SIDE = 640;
/** Around 1 MB each, so this stays well within what phones have. */
const MAX_PICTURES = 120;
/** Copying several at once makes phones miss a refresh of the screen. */
const COPIES_PER_REFRESH = 3;
/** Originals go back to the decoder quickly, because phones stop when too many are kept. */
const MAX_ORIGINALS = 5;
/** Small copies are quick to read and to copy. */
const MOST_OF_COPY = 8;
/** Farther away than this, in seconds, a picture says too little about where it is. */
const MAX_DISTANCE = 1.2;

interface Section {
  start: number;
  /** Where the next one starts, or null when it isn't known yet. */
  end: number | null;
}

interface Original {
  frame: VideoFrame;
  time: number;
}

/**
 * Follows a finger through one video. It reads whole sections, from one key frame to the next,
 * so moving back is as smooth as moving forward.
 */
export class Scrubber {
  private readonly packets: EncodedPacketSink;
  private pictures: PictureCopy[] = [];
  private originals: Original[] = [];
  private readonly sections: Section[] = [];
  private reading: Section | null = null;
  private job: DecoderJob | null = null;
  private rotation: VideoSample['rotation'] = 0;
  private target = 0;
  private direction = 1;
  private wake: (() => void) | null = null;
  private isWorking = false;
  private isResting = false;
  private isClosed = false;

  constructor(
    private readonly track: InputVideoTrack,
    private readonly decoders: DecoderPool,
    private readonly painter: Pick<Painter, 'copy' | 'release'>,
    private readonly isCopy: boolean,
  ) {
    this.packets = new EncodedPacketSink(track);
  }

  /** Says where the finger is, in seconds into the file. */
  moveTo(seconds: number): void {
    if (seconds !== this.target) {
      this.direction = seconds > this.target ? 1 : -1;
    }
    this.target = seconds;
    this.isResting = false;
    this.wake?.();
    if (!this.isWorking) {
      void this.work();
    }
  }

  /** The closest picture there is. Call it on every refresh of the screen. */
  find(): { picture: PictureCopy; distance: number } | null {
    this.copyOriginals();
    const picture = minBy(this.pictures, ({ timestamp }) => Math.abs(timestamp - this.target));
    return picture ? { picture, distance: Math.abs(picture.timestamp - this.target) } : null;
  }

  get isReading(): boolean {
    return this.isWorking || this.originals.length > 0;
  }

  /** Lets something else use the decoder. What was read stays ready. */
  rest(): void {
    this.isResting = true;
    this.wake?.();
  }

  close(): void {
    this.isClosed = true;
    this.job?.stop();
    this.originals.forEach(({ frame }) => frame.close());
    this.pictures.forEach((picture) => this.painter.release(picture));
    this.originals = [];
    this.pictures = [];
    this.wake?.();
  }

  private copyOriginals(): void {
    this.originals.splice(0, this.isCopy ? MOST_OF_COPY : COPIES_PER_REFRESH).forEach(({ frame, time }) => {
      const sample = new VideoSample(frame, { rotation: this.rotation, timestamp: time });
      this.pictures.push(this.painter.copy(sample, LONGEST_SIDE, this.isCopy));
      sample.close();
    });
    this.forgetFarthest();
    this.wake?.();
  }

  private forgetFarthest(): void {
    if (this.pictures.length <= MAX_PICTURES) {
      return;
    }
    const byDistance = sortBy(this.pictures, ({ timestamp }) => Math.abs(timestamp - this.target));
    const forgotten = byDistance.splice(MAX_PICTURES);
    this.pictures = byDistance;
    forgotten.forEach((picture) => {
      const index = this.sections.findIndex(({ start, end }) => picture.timestamp >= start && (end === null || picture.timestamp < end));
      // A section with holes has to be read again if the finger comes back
      if (index >= 0 && this.sections[index] !== this.reading) {
        this.sections.splice(index, 1);
      }
      this.painter.release(picture);
    });
  }

  private isRead(seconds: number): boolean {
    return this.sections.some(({ start, end }) => seconds >= start && end !== null && seconds < end);
  }

  private async work(): Promise<void> {
    this.isWorking = true;
    try {
      this.rotation = await this.track.getRotation();
      while (!this.isClosed && !this.isResting) {
        const next = await this.findSection();
        if (!next) {
          break;
        }
        await this.readSection(next);
      }
    } catch {
      // The sharp picture still comes when the finger stops
    } finally {
      this.isWorking = false;
    }
  }

  /** The key frame to read from: under the finger first, then the one it's moving toward. */
  private async findSection(): Promise<EncodedPacket | null> {
    const options = { verifyKeyPackets: true };
    if (!this.isRead(this.target)) {
      return (await this.packets.getKeyPacket(this.target, options)) ?? this.packets.getFirstPacket();
    }
    const current = this.sections.find(({ start, end }) => this.target >= start && end !== null && this.target < end);
    if (!current || current.end === null || this.pictures.length >= MAX_PICTURES) {
      return null;
    }
    const beside = this.direction > 0 ? current.end + 0.001 : current.start - 0.001;
    if (beside < 0 || beside === Infinity || this.isRead(beside)) {
      return null;
    }
    return this.packets.getKeyPacket(beside, options);
  }

  private async readSection(key: EncodedPacket): Promise<void> {
    const section: Section = { start: key.timestamp, end: null };
    if (this.sections.some(({ start, end }) => start === section.start && end !== null)) {
      // Asked for something past the end of the file, or before its first picture
      this.sections.push({ start: Math.min(this.target, key.timestamp), end: Infinity });
      return;
    }
    const line = await this.decoders.getLine(this.track, this.isCopy);
    const endTurn = await line?.takeTurn();
    if (!line || this.isClosed || this.isResting) {
      endTurn?.();
      return;
    }
    this.job?.stop();
    this.sections.push(section);
    this.reading = section;
    const job = line.start((frame, microseconds) => {
      const time = microseconds / 1e6;
      if (this.isClosed || time < section.start || (section.end !== null && time >= section.end)) {
        frame.close();
      } else {
        this.originals.push({ frame, time });
      }
    });
    this.job = job;

    let packet: EncodedPacket | null = key;
    let hasLeft = false;
    while (packet && !this.isClosed && !line.hasFailed) {
      if (packet !== key && packet.type === 'key') {
        section.end = packet.timestamp;
        break;
      }
      if (packet.timestamp >= section.start) {
        job.feed(packet);
      }
      await job.waitForRoom();
      await this.waitForSpace();
      // The finger is somewhere else already, so this section can wait
      if (this.isResting || Math.abs(this.target - packet.timestamp) > MAX_DISTANCE * 1.5) {
        hasLeft = true;
        break;
      }
      packet = await this.packets.getNextPacket(packet);
    }
    if (!hasLeft && !this.isClosed) {
      await job.flush();
      section.end ??= Infinity;
    } else {
      this.sections.splice(this.sections.indexOf(section), 1);
    }
    this.reading = null;
    endTurn?.();
  }

  private async waitForSpace(): Promise<void> {
    const most = this.isCopy ? MOST_OF_COPY : MAX_ORIGINALS;
    while (!this.isClosed && !this.isResting && this.originals.length >= most) {
      await new Promise<void>((resolve) => {
        this.wake = resolve;
      });
    }
  }
}
