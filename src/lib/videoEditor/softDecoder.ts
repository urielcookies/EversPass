import { isComputer } from './limits';
import workerUrl from './softDecoder.worker.ts?worker&url';

/** How a color plane sits over the picture: the place in it is the pixel times the step, plus the start. */
export interface PlaneSpot {
  width: number;
  height: number;
  step: [number, number];
  start: [number, number];
}

/** The numbers a camera wrote, before they are colors: brightness first, then the two color planes. */
export interface Planes {
  data: ArrayBuffer;
  width: number;
  height: number;
  color: PlaneSpot;
  /** Bits in each number, from 8 to 12. */
  depth: number;
  /** How many times larger the numbers were made. */
  scale: number;
  isFullRange: boolean;
  /** How the numbers become red, green and blue, as video files number it. */
  matrix: number;
}

export interface ReadOptions {
  /** Seconds into the file. */
  from: number;
  /** How many times smaller the pictures can be. */
  shrink: number;
  /** Every moment that will be drawn, in order, so nothing else is prepared. Without it, everything comes. */
  moments?: Float64Array<ArrayBuffer>;
}

export type ToDecoder =
  | { type: 'copy'; file: Blob }
  | { type: 'go on' }
  | { type: 'read'; file: Blob; options: ReadOptions; ahead: number }
  | { type: 'more'; spare: ArrayBuffer }
  | { type: 'stop' };
export type FromDecoder =
  | { type: 'ready' }
  | { type: 'progress'; seconds: number }
  | { type: 'done'; copy: ArrayBuffer }
  | { type: 'picture'; planes: Planes; timestamp: number; times: number }
  | { type: 'end' }
  | { type: 'failed'; reason: string };

/** Where our own decoder works, for video this device can't read by itself. */
interface Room {
  port: MessagePort;
  frame: HTMLIFrameElement;
}

const ROOM_ADDRESS = '/decoder/room.html';
const OPENING_MS = 8_000;
/** The decoder is a few megabytes, which can take a while on a slow connection. */
const LOADING_MS = 60_000;
/** A phone without enough memory closes the worker without a word. */
const SILENT_MS = 45_000;
/** Pictures that wait to be drawn. One in 4K takes 33 MB. */
const AHEAD = isComputer ? 4 : 3;

/** Open and waiting for work. Opening one takes a moment, and an export can need two at once. */
let idle: Room[] = [];
const IDLE_MS = 15_000;
let idleTimer: number | undefined;

/** The next message, or null when nothing comes. */
const listen = (port: MessagePort, longestMs: number): Promise<FromDecoder | null> =>
  new Promise((resolve) => {
    const timer = window.setTimeout(() => resolve(null), longestMs);
    port.onmessage = ({ data }: MessageEvent<FromDecoder>) => {
      window.clearTimeout(timer);
      resolve(data);
    };
  });

const waitForFrame = (frame: HTMLIFrameElement): Promise<boolean> =>
  new Promise((resolve) => {
    const finish = (isIsolated: boolean) => {
      window.clearTimeout(timer);
      window.removeEventListener('message', handleMessage);
      resolve(isIsolated);
    };
    const handleMessage = ({ data, origin, source }: MessageEvent<{ isRoomReady?: boolean; isIsolated?: boolean } | null>) => {
      if (origin === window.location.origin && source === frame.contentWindow && data?.isRoomReady) {
        finish(data.isIsolated === true);
      }
    };
    const timer = window.setTimeout(() => finish(false), OPENING_MS);
    window.addEventListener('message', handleMessage);
    frame.src = ROOM_ADDRESS;
    document.body.append(frame);
  });

const openRoom = async (): Promise<Room | null> => {
  const frame = document.createElement('iframe');
  frame.hidden = true;
  frame.title = 'EversPass';
  if (!(await waitForFrame(frame))) {
    frame.remove();
    return null;
  }
  const { port1: port, port2 } = new MessageChannel();
  frame.contentWindow?.postMessage(new URL(workerUrl, window.location.href).href, window.location.origin, [port2]);
  const first = await listen(port, LOADING_MS);
  if (first?.type !== 'ready') {
    frame.remove();
    return null;
  }
  return { port, frame };
};

const closeRoom = ({ port, frame }: Room): void => {
  port.close();
  frame.remove();
};

/** Gives the memory back. The next clip opens it again. */
export const closeSoftDecoder = (): void => {
  idle.forEach(closeRoom);
  idle = [];
};

const takeRoom = async (): Promise<Room | null> => idle.pop() ?? openRoom();

/** Some finish after everything else was closed, so nobody has to ask for this. */
const restRoom = (room: Room): void => {
  idle.push(room);
  window.clearTimeout(idleTimer);
  idleTimer = window.setTimeout(closeSoftDecoder, IDLE_MS);
};

/** Whether this browser lets us read video with several processor cores. */
export const canDecodeSoftly = async (): Promise<boolean> => {
  const room = await takeRoom();
  if (room) {
    restRoom(room);
  }
  return room !== null;
};

interface SoftCopyOptions {
  /** How far it is, in seconds into the file. Work goes on when this is done, so it can also pause. */
  onProgress: (seconds: number) => Promise<void>;
  signal: AbortSignal;
}

/** The small version of a video this device can't read, which it can play. */
export const makeSoftCopy = async (file: Blob, { onProgress, signal }: SoftCopyOptions): Promise<Blob> => {
  const room = await takeRoom();
  if (!room) {
    signal.throwIfAborted();
    throw new Error('The decoder did not open.');
  }
  const close = () => closeRoom(room);
  if (signal.aborted) {
    close();
    signal.throwIfAborted();
  }
  const send = (message: ToDecoder) => room.port.postMessage(message);
  // Only closing it stops a decoder in the middle of something
  signal.addEventListener('abort', close, { once: true });
  const stopped = new Promise<never>((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
  try {
    let next = listen(room.port, SILENT_MS);
    send({ type: 'copy', file });
    for (;;) {
      const message = await Promise.race([next, stopped]);
      if (message?.type === 'done') {
        restRoom(room);
        return new Blob([message.copy], { type: 'video/mp4' });
      }
      if (message?.type !== 'progress') {
        throw new Error(message?.type === 'failed' ? message.reason : 'The decoder stopped.');
      }
      await Promise.race([onProgress(message.seconds), stopped]);
      next = listen(room.port, SILENT_MS);
      send({ type: 'go on' });
    }
  } catch (error) {
    // What went wrong could still be in its memory
    close();
    throw error;
  } finally {
    signal.removeEventListener('abort', close);
  }
};

/** A picture from our own decoder, which the graphics chip turns into colors. */
export interface SoftPicture {
  planes: Planes;
  /** Seconds into the file. */
  timestamp: number;
  /** As it shows, after it's turned. */
  displayWidth: number;
  displayHeight: number;
  rotation: number;
  close: () => void;
}

/** The original pictures of a video this device can't read. Close each one, so the next can use its memory. */
export async function* readSoftPictures(file: Blob, rotation: number, options: ReadOptions): AsyncGenerator<SoftPicture, void, unknown> {
  const room = await takeRoom();
  if (!room) {
    throw new Error('The decoder did not open.');
  }
  const { port } = room;
  const send = (message: ToDecoder, transfer: Transferable[] = []) => port.postMessage(message, transfer);
  const arrived: FromDecoder[] = [];
  let wake = () => {};
  port.onmessage = ({ data }: MessageEvent<FromDecoder>) => {
    arrived.push(data);
    wake();
  };
  const next = async (): Promise<FromDecoder | null> => {
    if (arrived.length === 0) {
      await new Promise<void>((resolve) => {
        const timer = window.setTimeout(resolve, SILENT_MS);
        wake = () => {
          window.clearTimeout(timer);
          resolve();
        };
      });
    }
    return arrived.shift() ?? null;
  };
  let isOpen = true;
  let isWorking = true;
  try {
    send({ type: 'read', file, options, ahead: AHEAD });
    for (;;) {
      const message = await next();
      if (message?.type === 'end') {
        isWorking = false;
        return;
      }
      if (message?.type !== 'picture') {
        isOpen = false;
        throw new Error(message?.type === 'failed' ? message.reason : 'The decoder stopped.');
      }
      const { planes, timestamp, times } = message;
      const isTurned = rotation % 180 !== 0;
      let left = times;
      const close = () => {
        left -= 1;
        if (left === 0 && isOpen) {
          send({ type: 'more', spare: planes.data }, [planes.data]);
        }
      };
      const picture: SoftPicture = {
        planes,
        timestamp,
        displayWidth: isTurned ? planes.height : planes.width,
        displayHeight: isTurned ? planes.width : planes.height,
        rotation,
        close,
      };
      for (let time = 0; time < times; time += 1) {
        yield picture;
      }
    }
  } finally {
    if (isOpen && isWorking) {
      send({ type: 'stop' });
      for (let message = await next(); message?.type !== 'end'; message = await next()) {
        if (!message || message.type === 'failed') {
          isOpen = false;
          break;
        }
      }
    }
    if (isOpen) {
      // What was still open belongs to the clip before
      isOpen = false;
      restRoom(room);
    } else {
      closeRoom(room);
    }
  }
}
