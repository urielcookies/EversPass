import { AudioSample, CustomAudioDecoder, registerDecoder, type AudioCodec, type EncodedPacket } from 'mediabunny';

const HEADER_BYTES = 7;
const LONGEST_FRAME = 8191;
const MOST_WAITING = 20;
const SAMPLE_RATES = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350];
/** The ordinary kind of AAC. The others that can be labeled are built on it. */
const PLAIN_KIND = 2;
const LABELED_KINDS = [PLAIN_KIND, 5, 29];

interface Label {
  rateIndex: number;
  channels: number;
}

const toBytes = (data: AllowSharedBufferSource): Uint8Array =>
  ArrayBuffer.isView(data) ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength) : new Uint8Array(data);

const readLabel = ({ description, sampleRate, numberOfChannels }: AudioDecoderConfig): Label | null => {
  const [first, second] = description ? toBytes(description) : [];
  const isDescribed = first !== undefined && second !== undefined;
  const kind = isDescribed ? first >> 3 : PLAIN_KIND;
  const rateIndex = isDescribed ? ((first & 7) << 1) | (second >> 7) : SAMPLE_RATES.indexOf(sampleRate);
  const channels = isDescribed ? (second >> 3) & 15 : numberOfChannels;
  const canLabel = LABELED_KINDS.includes(kind) && rateIndex >= 0 && rateIndex < SAMPLE_RATES.length && channels >= 1 && channels <= 7;
  return canLabel ? { rateIndex, channels } : null;
};

/** The ADTS header, which says how long the frame is and how to read it. */
const addLabel = (frame: Uint8Array, { rateIndex, channels }: Label): Uint8Array => {
  const length = frame.length + HEADER_BYTES;
  if (length > LONGEST_FRAME) {
    return frame;
  }
  const labeled = new Uint8Array(length);
  labeled.set([
    0xff,
    0xf1,
    ((PLAIN_KIND - 1) << 6) | (rateIndex << 2) | (channels >> 2),
    ((channels & 3) << 6) | (length >> 11),
    (length >> 3) & 0xff,
    ((length & 7) << 5) | 0x1f,
    0xfc,
  ]);
  labeled.set(frame, HEADER_BYTES);
  return labeled;
};

const describe = ({ rateIndex, channels }: Label): Uint8Array<ArrayBuffer> =>
  new Uint8Array([(PLAIN_KIND << 3) | (rateIndex >> 1), ((rateIndex & 1) << 7) | (channels << 3)]);

/** The browser's own decoder, with a label on every frame. */
class LabeledAacDecoder extends CustomAudioDecoder {
  private decoder: AudioDecoder | null = null;
  private label: Label | null = null;
  private goOn: (() => void) | null = null;

  static override supports(codec: AudioCodec, config: AudioDecoderConfig): boolean {
    return codec === 'aac' && readLabel(config) !== null;
  }

  init(): void {
    const label = readLabel(this.config);
    if (!label) {
      throw new Error('This AAC sound cannot be labeled.');
    }
    this.label = label;
    this.decoder = new AudioDecoder({
      output: (data) => this.onSample(new AudioSample(data)),
      error: (error) => {
        this.goOn?.();
        this.onError(error);
      },
    });
    this.decoder.addEventListener('dequeue', () => this.goOn?.());
    this.decoder.configure({ ...this.config, description: this.config.description ?? describe(label) });
  }

  async decode(packet: EncodedPacket): Promise<void> {
    if (!this.decoder || !this.label) {
      return;
    }
    this.decoder.decode(packet.clone({ data: addLabel(packet.data, this.label) }).toEncodedAudioChunk());
    if (this.decoder.decodeQueueSize > MOST_WAITING) {
      await new Promise<void>((resolve) => {
        this.goOn = resolve;
      });
      this.goOn = null;
    }
  }

  async flush(): Promise<void> {
    await this.decoder?.flush();
  }

  close(): void {
    this.goOn?.();
    if (this.decoder && this.decoder.state !== 'closed') {
      this.decoder.close();
    }
  }
}

/** A moment of silence in stereo at 48000. */
const SILENCE = new Uint8Array([0x21, 0x00, 0x49, 0x90, 0x02, 0x19, 0x00, 0x23, 0x80]);
const SILENCE_LABEL: Label = { rateIndex: 3, channels: 2 };
const SILENT_FRAMES = 4;

const canRead = async (frame: Uint8Array): Promise<boolean> => {
  let count = 0;
  let hasFailed = false;
  const decoder = new AudioDecoder({
    output: (data) => {
      count += data.numberOfFrames;
      data.close();
    },
    error: () => {
      hasFailed = true;
    },
  });
  try {
    decoder.configure({ codec: 'mp4a.40.2', sampleRate: 48000, numberOfChannels: 2, description: describe(SILENCE_LABEL) });
    for (let index = 0; index < SILENT_FRAMES; index += 1) {
      decoder.decode(new EncodedAudioChunk({ type: 'key', timestamp: Math.round((index * 1024 * 1e6) / 48000), data: frame }));
    }
    await decoder.flush();
    return !hasFailed && count > 0;
  } catch {
    return false;
  } finally {
    if (decoder.state !== 'closed') {
      decoder.close();
    }
  }
};

let preparing: Promise<void> | null = null;

/** Edge 159 on Android only reads AAC with a label on every frame, and says it can read it without. Only trying it tells. */
export const prepareAac = (): Promise<void> => {
  preparing ??= (async () => {
    if ('AudioDecoder' in window && !(await canRead(SILENCE)) && (await canRead(addLabel(SILENCE, SILENCE_LABEL)))) {
      registerDecoder(LabeledAacDecoder);
    }
  })();
  return preparing;
};
