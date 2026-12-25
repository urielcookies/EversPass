import { VideoSampleSink, type InputVideoTrack, type VideoSample } from 'mediabunny';

/** Phones stop decoding when too many pictures are kept, so this stays low. */
const READY_FRAMES = 3;

/** Reads one clip's pictures a little ahead of when they are needed. */
export class Reel {
  private readonly frames: AsyncGenerator<VideoSample, void, unknown>;
  private queue: VideoSample[] = [];
  private shown: VideoSample | null = null;
  private isPulling = false;
  private isDone = false;
  private isClosed = false;

  constructor(
    readonly clipId: string,
    track: InputVideoTrack,
    from: number,
    to: number,
    private readonly readyFrames = READY_FRAMES,
  ) {
    this.frames = new VideoSampleSink(track).samples(from, to);
    void this.pull();
  }

  get isReady(): boolean {
    return this.queue.length > 0 || this.isDone;
  }

  /** The picture for this moment of the file, only when it's a new one. */
  take(time: number): VideoSample | null {
    while (this.queue.length > 1 && this.queue[1].timestamp <= time) {
      this.queue.shift()?.close();
    }
    void this.pull();
    const [frame] = this.queue;
    if (!frame || frame === this.shown) {
      return null;
    }
    this.shown = frame;
    return frame;
  }

  /** How many seconds the pictures are late, when this device can't keep up. */
  getDelay(time: number): number {
    const newest = this.queue.at(-1);
    return this.isDone || !newest ? 0 : time - newest.timestamp;
  }

  close(): void {
    this.isClosed = true;
    this.queue.forEach((frame) => frame.close());
    this.queue = [];
    void this.frames.return(undefined).catch(() => undefined);
  }

  private async pull(): Promise<void> {
    if (this.isPulling) {
      return;
    }
    this.isPulling = true;
    try {
      while (!this.isDone && !this.isClosed && this.queue.length < this.readyFrames) {
        const next = await this.frames.next();
        if (next.done) {
          this.isDone = true;
        } else if (this.isClosed) {
          next.value.close();
        } else {
          this.queue.push(next.value);
        }
      }
    } catch {
      // The rest of this clip can't be read. Its last picture stays until the next clip
      this.isDone = true;
    } finally {
      this.isPulling = false;
    }
  }
}
