export type Way = 'landscape' | 'portrait';

/** Phones that can't turn the screen sometimes never answer. */
const PATIENCE_MS = 2_500;
/** How long the screen takes to turn after that. */
const TURNING_MS = 900;

const wait = (ms: number): Promise<void> => new Promise((resolve) => window.setTimeout(resolve, ms));
const isTurned = (way: Way): boolean => window.matchMedia(`(orientation: ${way})`).matches;

/** Safari doesn't have it, and TypeScript doesn't know it. */
type Lockable = ScreenOrientation & { lock?: (way: Way) => Promise<void> };
const getOrientation = (): Lockable | undefined => window.screen.orientation;

let isHeld = false;
let isFullScreenOurs = false;

const waitUntilTurned = async (way: Way): Promise<boolean> => {
  const until = performance.now() + TURNING_MS;
  while (!isTurned(way) && performance.now() < until) {
    await wait(50);
  }
  return isTurned(way);
};

/** The screen follows how someone holds the phone again. */
export const releaseScreen = (): void => {
  if (isHeld) {
    isHeld = false;
    getOrientation()?.unlock();
  }
  if (isFullScreenOurs && document.fullscreenElement) {
    void document.exitFullscreen().catch(() => undefined);
  }
  isFullScreenOurs = false;
};

const hold = async (way: Way): Promise<void> => {
  const orientation = getOrientation();
  // Chrome on Android turns the screen, but doesn't always say so
  isHeld = true;
  // Installed apps can turn right away. In a browser it only works on the whole screen
  await orientation?.lock?.(way).catch(async () => {
    if (!document.fullscreenElement) {
      isFullScreenOurs = true;
      await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
    }
    await orientation.lock?.(way);
  });
};

/** Turns the screen of a phone, and says whether that worked. Someone has to press something first. */
export const turnScreen = async (way: Way): Promise<boolean> => {
  const isAlreadyFree = isFullScreenOurs && !document.fullscreenElement;
  if (isAlreadyFree) {
    releaseScreen();
  } else if (isHeld) {
    releaseScreen();
    if (await waitUntilTurned(way)) {
      return true;
    }
  }
  if (isTurned(way)) {
    return true;
  }
  if (!getOrientation()?.lock || !window.matchMedia('(pointer: coarse)').matches) {
    return false;
  }
  await Promise.race([hold(way).catch(() => undefined), wait(PATIENCE_MS)]);
  if (await waitUntilTurned(way)) {
    return true;
  }
  releaseScreen();
  return false;
};
