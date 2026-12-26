import { VideoSampleSink, type InputVideoTrack, type VideoSample } from 'mediabunny';
import { describeConfig, getDecoderSize } from './decoders';
import { hideFullRange } from './hevcRange';
import { borrowDecoder } from './opening';

/** How a picture was filmed: with every value from 0 to 1023, or only those from 64 to 940. */
export type Range = 'full' | 'limited';

/**
 * Browsers turn ten bits into eight, unless a video says it has the colors of newer screens.
 * No real video has these two pairs, so they also say what a picture went through.
 */
const PRIMARIES: string = 'bt2020';
const TRANSFERS: Record<Range, string> = { full: 'iec61966-2-1', limited: 'linear' };

const getLabel = (range: Range) => ({ primaries: PRIMARIES, transfer: TRANSFERS[range], matrix: 'bt709', fullRange: false }) as VideoColorSpaceInit;

const GIVE_UP_MS = 10_000;
/** The kinds of clips that were tried, since clips from one camera are all the same kind. */
const tried = new Map<string, Promise<boolean>>();

export const getRange = (sample: VideoSample): Range | null => {
  const { primaries, transfer }: { primaries: string | null; transfer: string | null } = sample.colorSpace;
  if (primaries !== PRIMARIES) {
    return null;
  }
  return transfer === TRANSFERS.full ? 'full' : transfer === TRANSFERS.limited ? 'limited' : null;
};

interface DeepContext extends OffscreenCanvasRenderingContext2D {
  getContextAttributes?: () => { colorType?: string };
}

/** Canvases that keep more than eight bits are new, so not every browser has them. */
export const createDeepContext = (width: number, height: number): OffscreenCanvasRenderingContext2D | null => {
  try {
    const settings = { alpha: false, colorType: 'float16' } as CanvasRenderingContext2DSettings;
    const context = new OffscreenCanvas(width, height).getContext('2d', settings) as DeepContext | null;
    return context?.getContextAttributes?.().colorType === 'float16' ? context : null;
  } catch {
    return null;
  }
};

const toBytes = (description: AllowSharedBufferSource): Uint8Array =>
  ArrayBuffer.isView(description) ? new Uint8Array(description.buffer, description.byteOffset, description.byteLength) : new Uint8Array(description);

const relabel = (config: VideoDecoderConfig): VideoDecoderConfig | null => {
  if (!config.description || !/^(hvc1|hev1)/.test(config.codec)) {
    return null;
  }
  const isFull = config.colorSpace?.fullRange === true;
  const description = isFull ? hideFullRange(toBytes(config.description)) : config.description;
  return description && { ...config, description, colorSpace: getLabel(isFull ? 'full' : 'limited') };
};

/** Reads a real picture, because browsers can ignore what a video says. */
const works = async (track: InputVideoTrack, config: VideoDecoderConfig): Promise<boolean> => {
  const loan = await borrowDecoder(getDecoderSize(config));
  const samples = new VideoSampleSink(track).samples();
  let timer: number | undefined;
  const giveUp = new Promise<null>((resolve) => {
    timer = window.setTimeout(() => resolve(null), GIVE_UP_MS);
  });
  try {
    const first = await Promise.race([samples.next(), giveUp]);
    const sample = first?.value;
    const isRight = Boolean(sample && getRange(sample));
    sample?.close();
    return isRight;
  } catch {
    return false;
  } finally {
    window.clearTimeout(timer);
    await samples.return().catch(() => undefined);
    loan.giveBack();
  }
};

/** Makes a log video come out with everything the camera kept. Without it, colors still work with less detail. */
export const keepAllDetail = async (track: InputVideoTrack): Promise<void> => {
  const original = await track.getDecoderConfig().catch(() => null);
  const config = original && createDeepContext(2, 2) ? relabel(original) : null;
  if (!original || !config) {
    return;
  }
  const kind = describeConfig(config);
  track.getDecoderConfig = async () => config;
  const trying = tried.get(kind) ?? works(track, config);
  tried.set(kind, trying);
  if (!(await trying)) {
    track.getDecoderConfig = async () => original;
  }
};
