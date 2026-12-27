import {
  ALL_FORMATS,
  BlobSource,
  BufferTarget,
  EncodedPacketSink,
  Input,
  Mp4OutputFormat,
  Output,
  VideoSample,
  VideoSampleSource,
  type EncodedPacket,
} from 'mediabunny';
import type { FromDecoder, Planes, ReadOptions, ToDecoder } from './softDecoder';

/** What scripts/decoder/decoder.c offers. */
interface Decoder {
  _malloc: (size: number) => number;
  _free: (place: number) => void;
  _open_decoder: (isHevc: number, settings: number, size: number, threads: number) => number;
  _close_decoder: () => void;
  _send_packet: (data: number, size: number, microseconds: number) => number;
  _receive_picture: () => number;
  _get_microseconds: () => number;
  _get_width: () => number;
  _get_height: () => number;
  _write_small: (times: number, width: number, height: number, to: number) => number;
  _keep_picture: () => void;
  _get_kept_width: () => number;
  _get_kept_height: () => number;
  _get_depth: () => number;
  _is_half_as_wide: () => number;
  _is_half_as_high: () => number;
  _is_full_range: () => number;
  _get_matrix: () => number;
  _get_plane: (plane: number) => number;
  _get_line: (plane: number) => number;
  _write_plane: (plane: number, across: number, down: number, width: number, height: number, to: number) => number;
}

const PAGE_BYTES = 65536;
const FIRST_MEMORY = 134217728;
const MOST_MEMORY = 2147483648;
/** As sharp as the preview gets. */
const COPY_SIDE = 1280;
/** Seconds between key frames. Short, so any moment is quick to reach. */
const COPY_KEY_FRAMES = 1 / 3;
/** Pictures closer together than this, in seconds, are left out. */
const COPY_SPACING = 1 / 32;
const COPY_BITRATE = 4_000_000;
/** Copies are made in memory, so long videos get smaller ones. */
const LONG_VIDEO = 180;
const LONG_COPY_BITRATE = 1_500_000;
/** Phones have a few fast cores, and more work than those can take made it slower. */
const THREADS = /Android/.test(navigator.userAgent) ? 4 : Math.min(8, navigator.hardwareConcurrency);
const REPORT_EVERY_MS = 400;

const memory = new WebAssembly.Memory({ initial: FIRST_MEMORY / PAGE_BYTES, maximum: MOST_MEMORY / PAGE_BYTES, shared: true });
/** Memory can grow at any time, and what was made before only reaches the old part. */
const getBytes = (): Uint8Array => new Uint8Array(memory.buffer);

let loading: Promise<Decoder> | null = null;
const loadDecoder = (): Promise<Decoder> => {
  loading ??= import(/* @vite-ignore */ `${self.location.origin}/decoder/decoder.mjs`).then(({ default: create }) => create({ wasmMemory: memory }));
  return loading;
};

const toBytes = (settings: AllowSharedBufferSource): Uint8Array =>
  ArrayBuffer.isView(settings) ? new Uint8Array(settings.buffer, settings.byteOffset, settings.byteLength) : new Uint8Array(settings);

/** Every picture of a video, a few at once. The decoder holds one at a time, so use it before asking for the next. */
async function* readPictures(decoder: Decoder, sink: EncodedPacketSink, config: VideoDecoderConfig, start?: EncodedPacket): AsyncGenerator<number, void, unknown> {
  let room = 0;
  let place = 0;
  const put = (data: Uint8Array): void => {
    if (data.length > room) {
      decoder._free(place);
      room = data.length * 2;
      place = decoder._malloc(room);
    }
    getBytes().set(data, place);
  };
  const take = function* () {
    for (let result = decoder._receive_picture(); result !== 0 && result !== -1; result = decoder._receive_picture()) {
      if (result < 0) {
        throw new Error('The decoder could not read a picture.');
      }
      yield decoder._get_microseconds() / 1e6;
    }
  };
  try {
    const settings = config.description ? toBytes(config.description) : new Uint8Array();
    put(settings);
    if (decoder._open_decoder(/^(hvc1|hev1)/.test(config.codec) ? 1 : 0, place, settings.length, THREADS) < 0) {
      throw new Error('The decoder did not open.');
    }
    for await (const packet of sink.packets(start)) {
      put(packet.data);
      if (decoder._send_packet(place, packet.data.length, packet.microsecondTimestamp) < 0) {
        throw new Error('The decoder did not take a packet.');
      }
      yield* take();
    }
    decoder._send_packet(0, 0, 0);
    yield* take();
  } finally {
    decoder._close_decoder();
    decoder._free(place);
  }
}

const makeCopy = async (file: Blob, report: (seconds: number) => Promise<void>): Promise<ArrayBuffer> => {
  const decoder = await loadDecoder();
  const input = new Input({ formats: ALL_FORMATS, source: new BlobSource(file) });
  const target = new BufferTarget();
  const output = new Output({ format: new Mp4OutputFormat(), target });
  let place = 0;
  try {
    const track = await input.getPrimaryVideoTrack();
    const config = await track?.getDecoderConfig();
    if (!track || !config) {
      throw new Error('There is no video to read.');
    }
    const source = new VideoSampleSource({
      codec: 'avc',
      bitrate: (await track.computeDuration()) > LONG_VIDEO ? LONG_COPY_BITRATE : COPY_BITRATE,
      keyFrameInterval: COPY_KEY_FRAMES,
    });
    output.addVideoTrack(source, { rotation: await track.getRotation() });
    await output.start();

    const colorSpace = { ...config.colorSpace, fullRange: false };
    let [times, width, height, bytes] = [1, 0, 0, 0];
    let last = -Infinity;
    let reportedAt = performance.now();
    for await (const timestamp of readPictures(decoder, new EncodedPacketSink(track), config)) {
      if (timestamp < 0 || timestamp - last <= COPY_SPACING) {
        continue;
      }
      if (!place) {
        const [fullWidth, fullHeight] = [decoder._get_width(), decoder._get_height()];
        times = Math.max(1, Math.floor(Math.max(fullWidth, fullHeight) / COPY_SIDE));
        width = Math.floor(fullWidth / times / 2) * 2;
        height = Math.floor(fullHeight / times / 2) * 2;
        bytes = (width * height * 3) / 2;
        place = decoder._malloc(bytes);
      }
      if (decoder._write_small(times, width, height, place) < 0) {
        throw new Error('The decoder does not know these colors.');
      }
      const sample = new VideoSample(getBytes().slice(place, place + bytes), { format: 'I420', codedWidth: width, codedHeight: height, timestamp, duration: COPY_SPACING, colorSpace });
      await source.add(sample);
      sample.close();
      last = timestamp;
      if (performance.now() - reportedAt > REPORT_EVERY_MS) {
        await report(timestamp);
        reportedAt = performance.now();
      }
    }
    await output.finalize();
    if (!target.buffer) {
      throw new Error('The copy came out empty.');
    }
    return target.buffer;
  } catch (error) {
    await output.cancel().catch(() => undefined);
    throw error;
  } finally {
    decoder._free(place);
    input.dispose();
  }
};

/** One direction of a color plane: how many numbers become one, and where that sits over the picture. */
const placeColor = (size: number, shrink: number, isHalf: boolean, isBetween: boolean) => {
  const joined = isHalf && shrink % 2 === 0 ? shrink / 2 : shrink;
  const half = isHalf ? 0.5 : 1;
  // The middle of the first pixel, in the numbers of the file
  const first = (0.5 * shrink - 0.5) * half - (isBetween ? 0.25 : 0);
  return { joined, size: isHalf && shrink % 2 !== 0 ? size / 2 : size, step: (shrink * half) / joined, start: (first + 0.5) / joined - 0.5 };
};

/** Takes the kept picture out of the decoder with every bit it has. */
const takePlanes = (decoder: Decoder, shrink: number, spare: ArrayBuffer | undefined): Planes => {
  const depth = decoder._get_depth();
  if (depth === 0) {
    throw new Error('The decoder does not know these colors.');
  }
  const width = Math.floor(decoder._get_kept_width() / shrink / 2) * 2;
  const height = Math.floor(decoder._get_kept_height() / shrink / 2) * 2;
  const isHigh = decoder._is_half_as_high() === 1;
  const across = placeColor(width, shrink, decoder._is_half_as_wide() === 1, false);
  const down = placeColor(height, shrink, isHigh, isHigh);
  const bytes = (width * height + 2 * across.size * down.size) * 2;
  const data = spare?.byteLength === bytes ? spare : new ArrayBuffer(bytes);
  // Nothing has to be worked out when it keeps its size
  const isPlain = shrink === 1 && depth > 8;
  const space = isPlain ? 0 : decoder._malloc(width * height * 2);
  let place = 0;
  [0, 1, 2].forEach((plane) => {
    const [w, h] = plane ? [across.size, down.size] : [width, height];
    if (!isPlain && decoder._write_plane(plane, plane ? across.joined : shrink, plane ? down.joined : shrink, w, h, space) < 0) {
      throw new Error('There is not enough memory.');
    }
    const from = isPlain ? decoder._get_plane(plane) : space;
    const line = isPlain ? decoder._get_line(plane) : w * 2;
    const bytesOfAll = getBytes();
    if (line === w * 2) {
      new Uint8Array(data, place, w * h * 2).set(bytesOfAll.subarray(from, from + w * h * 2));
    } else {
      const to = new Uint8Array(data, place, w * h * 2);
      for (let row = 0; row < h; row += 1) {
        to.set(bytesOfAll.subarray(from + row * line, from + row * line + w * 2), row * w * 2);
      }
    }
    place += w * h * 2;
  });
  decoder._free(space);
  return {
    data,
    width,
    height,
    color: { width: across.size, height: down.size, step: [across.step, down.step], start: [across.start, down.start] },
    depth,
    scale: isPlain ? 1 : 16,
    isFullRange: decoder._is_full_range() === 1,
    matrix: decoder._get_matrix(),
  };
};

/** Pictures can only be made while there's room for them. */
interface Supply {
  take: () => Promise<ArrayBuffer | undefined>;
  isStopped: () => boolean;
}

const readOriginal = async (file: Blob, { from, shrink, moments }: ReadOptions, supply: Supply, give: (planes: Planes, timestamp: number, times: number) => void): Promise<void> => {
  const decoder = await loadDecoder();
  const input = new Input({ formats: ALL_FORMATS, source: new BlobSource(file) });
  try {
    const track = await input.getPrimaryVideoTrack();
    const config = await track?.getDecoderConfig();
    if (!track || !config) {
      throw new Error('There is no video to read.');
    }
    const sink = new EncodedPacketSink(track);
    let used = 0;
    let kept: number | null = null;
    /** How many of the moments show the kept picture, when the next one comes at that time. */
    const countUntil = (next: number): number => {
      if (!moments) {
        return next > from ? 1 : 0;
      }
      const before = used;
      while (used < moments.length && moments[used] < next) {
        used += 1;
      }
      return used - before;
    };
    const giveKept = async (next: number): Promise<void> => {
      const times = kept === null ? 0 : countUntil(next);
      if (kept !== null && times > 0) {
        const spare = await supply.take();
        if (!supply.isStopped()) {
          give(takePlanes(decoder, shrink, spare), kept, times);
        }
      }
    };
    // Some cameras store a later picture before the first ones, and those can only be read from the beginning
    const start = (await sink.getKeyPacket(from)) ?? undefined;
    for await (const timestamp of readPictures(decoder, sink, config, start)) {
      await giveKept(timestamp);
      if (supply.isStopped() || (moments && used === moments.length)) {
        return;
      }
      decoder._keep_picture();
      kept = timestamp;
    }
    // The decoder closed, but the last picture is still there
    await giveKept(Infinity);
  } finally {
    input.dispose();
  }
};

self.onmessage = ({ ports: [port] }: MessageEvent<null>) => {
  const send = (message: FromDecoder, transfer: Transferable[] = []) => port.postMessage(message, transfer);
  let goOn = () => {};
  let room = 0;
  let isStopped = false;
  let spares: ArrayBuffer[] = [];
  const supply: Supply = {
    take: async () => {
      while (room === 0 && !isStopped) {
        await new Promise<void>((resolve) => {
          goOn = resolve;
        });
      }
      room -= 1;
      return spares.pop();
    },
    isStopped: () => isStopped,
  };
  port.onmessage = async ({ data }: MessageEvent<ToDecoder>) => {
    if (data.type === 'more') {
      room += 1;
      spares.push(data.spare);
    }
    isStopped = data.type === 'stop' || (isStopped && data.type === 'more');
    if (data.type === 'go on' || data.type === 'more' || data.type === 'stop') {
      goOn();
      return;
    }
    try {
      if (data.type === 'read') {
        room = data.ahead;
        spares = [];
        await readOriginal(data.file, data.options, supply, (planes, timestamp, times) => send({ type: 'picture', planes, timestamp, times }, [planes.data]));
        send({ type: 'end' });
        return;
      }
      const copy = await makeCopy(data.file, async (seconds) => {
        const answer = new Promise<void>((resolve) => {
          goOn = resolve;
        });
        send({ type: 'progress', seconds });
        await answer;
      });
      send({ type: 'done', copy }, [copy]);
    } catch (error) {
      send({ type: 'failed', reason: String(error) });
    }
  };
  // Loading it now makes the first clip start sooner
  loadDecoder().then(
    () => send({ type: 'ready' }),
    (error: unknown) => send({ type: 'failed', reason: String(error) }),
  );
};
