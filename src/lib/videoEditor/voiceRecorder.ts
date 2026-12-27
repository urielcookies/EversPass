import { makeWave } from './wave';

/** Why nothing can be recorded. */
export type RecorderProblem = 'blocked' | 'missing' | 'busy' | 'browser';

export class RecorderError extends Error {
  constructor(readonly problem: RecorderProblem) {
    super(problem);
  }
}

const PIECE = 2048;
/** Runs next to the page, so a busy page never loses a sound. */
const CATCHER = `registerProcessor('catcher', class extends AudioWorkletProcessor {
  constructor() {
    super();
    this.piece = new Float32Array(${PIECE});
    this.filled = 0;
  }
  process([[sound]]) {
    if (sound) {
      this.piece.set(sound, this.filled);
      this.filled += sound.length;
    }
    if (this.filled === ${PIECE}) {
      this.port.postMessage({ sound: this.piece.slice(), end: currentTime + 128 / sampleRate });
      this.filled = 0;
    }
    return true;
  }
});`;

const findProblem = (error: unknown): RecorderProblem => {
  const name = error instanceof DOMException ? error.name : '';
  return name === 'NotAllowedError' || name === 'SecurityError' ? 'blocked' : name === 'NotFoundError' || name === 'OverconstrainedError' ? 'missing' : 'busy';
};

const toWhole = (sound: Float32Array): Int16Array<ArrayBuffer> => Int16Array.from(sound, (value) => Math.round(Math.max(-1, Math.min(1, value)) * 32_767));

/** The microphone, from when someone allows it until it's closed. It keeps when every sound came in, so a voice fits its video. */
export class VoiceRecorder {
  private pieces: Int16Array<ArrayBuffer>[] = [];
  private isKeeping = false;
  /** When the first sound that's kept came in, by the microphone's clock, in seconds. */
  private from: number | null = null;
  private level = 0;

  private constructor(
    private readonly stream: MediaStream,
    private readonly context: AudioContext,
  ) {
    const catcher = new AudioWorkletNode(context, 'catcher', { channelCount: 1, channelCountMode: 'explicit' });
    catcher.port.onmessage = ({ data }: MessageEvent<{ sound: Float32Array; end: number }>) => {
      this.level = data.sound.reduce((most, value) => Math.max(most, Math.abs(value)), 0);
      if (this.isKeeping) {
        this.from ??= data.end - PIECE / context.sampleRate;
        this.pieces.push(toWhole(data.sound));
      }
    };
    // Some browsers only run what leads to the speakers, and this stays silent
    context.createMediaStreamSource(stream).connect(catcher).connect(context.destination);
  }

  /** Asks for the microphone. Call it right after a tap. */
  static async open(): Promise<VoiceRecorder> {
    if (typeof AudioWorkletNode === 'undefined' || !navigator.mediaDevices) {
      throw new RecorderError('browser');
    }
    const context = new AudioContext({ latencyHint: 'interactive' });
    const address = URL.createObjectURL(new Blob([CATCHER], { type: 'text/javascript' }));
    let stream: MediaStream | null = null;
    try {
      // The video is silent meanwhile, and taking its echo away would only make the voice worse
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: true, autoGainControl: true } });
      await context.audioWorklet.addModule(address);
      await context.resume();
      return new VoiceRecorder(stream, context);
    } catch (error) {
      stream?.getTracks().forEach((track) => track.stop());
      void context.close().catch(() => undefined);
      throw new RecorderError(findProblem(error));
    } finally {
      URL.revokeObjectURL(address);
    }
  }

  start(): void {
    this.isKeeping = true;
  }

  /** How loud it is right now, from 0 to 1. */
  getLevel(): number {
    return Math.min(1, this.level);
  }

  /** The recording, and how many seconds of it came before a moment of the page's clock, in milliseconds. */
  finish(moment: number): { sound: Blob; before: number } {
    const at = this.context.currentTime - (performance.now() - moment) / 1000 + this.delay;
    return { sound: makeWave(this.pieces, this.context.sampleRate), before: Math.max(0, at - (this.from ?? at)) };
  }

  close(): void {
    this.isKeeping = false;
    this.stream.getTracks().forEach((track) => track.stop());
    void this.context.close().catch(() => undefined);
  }

  /** How long a sound takes from the microphone to here, in seconds. */
  private get delay(): number {
    const settings: MediaTrackSettings & { latency?: number } = this.stream.getAudioTracks()[0]?.getSettings() ?? {};
    const { latency = 0 } = settings;
    return latency < 0.3 ? latency : 0;
  }
}
