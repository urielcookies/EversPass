/**
 * iPads and iPhones close decoders without warning, or the whole page, when it keeps too many pictures.
 * What they get here is kept apart, so other devices stay as they are.
 */
export const isAppleTouch = navigator.vendor.startsWith('Apple') && navigator.maxTouchPoints > 1;

/**
 * An iPad mini has too little memory for 8K, and closes the page. Safari doesn't say how much there is,
 * so this goes by its screen, which no other iPad or iPhone has.
 */
export const isTooSmallFor8K = isAppleTouch && Math.min(window.screen.width, window.screen.height) === 744;

export const LARGEST_4K = 4096 * 2304;
const LARGEST_2K = 2800 * 1600;

/** Computers with Windows or Linux. Some of those with a touchpad say they have a touch screen. */
export const isWindowsOrLinux = /^(Win|Linux (x86_64|i686))/.test(navigator.platform);
const isAndroid = /Android/.test(navigator.userAgent);
export const isComputer = isWindowsOrLinux || (/^Mac/.test(navigator.platform) && !isAppleTouch);

/** Videos with more pixels than this use everything the device has for decoding. */
export const LARGEST_SHARED = isAppleTouch ? LARGEST_2K : LARGEST_4K;
/** Giving a decoder more than this at once makes phones miss refreshes of the screen. */
const MAX_INSIDE = isAppleTouch ? 4 : 8;
/** Originals go back to the decoder quickly, because phones stop when too many are kept. */
const MAX_ORIGINALS = isAppleTouch ? 3 : 6;

/** Chrome on Linux stops when ten pictures in 8K are kept, counting the ones still on their way out. */
const MAX_INSIDE_8K = isWindowsOrLinux ? 4 : MAX_INSIDE;
const MAX_ORIGINALS_8K = isWindowsOrLinux ? 3 : MAX_ORIGINALS;
/** Chrome and Edge on Windows stop when nine pictures in 4K are kept. Firefox doesn't. */
const MAX_INSIDE_4K = 3;
const MAX_ORIGINALS_4K = 2;
const isChromeOnWindows = /^Win/.test(navigator.platform) && !/Firefox\//.test(navigator.userAgent);
/** Edge loses pictures when an HEVC decoder gets a key frame while it still has others, and then playing freezes. */
export const needsEmptyDecoder = (codec: string): boolean => isChromeOnWindows && /^(hvc1|hev1)/.test(codec);
/** On the way to a single picture, the ones before it go back right away, so the decoder doesn't stop there either. */
export const dropsOlder = isWindowsOrLinux || isAndroid;

export interface DecoderLimits {
  /** Packets a decoder gets before it has to return pictures. */
  inside: number;
  /** Pictures that wait to be copied. */
  originals: number;
  /** Single pictures don't leave the next ones waiting in memory either. */
  dropsExtra: boolean;
  /** Drawing the playhead between pictures made the browser miss refreshes, so there they move together. */
  movesWithPictures: boolean;
  /** Reading many pictures of the next clip at once made the one that plays late. */
  loadsGently: boolean;
}

export const findLimits = (pixels: number): DecoderLimits => {
  if (pixels > LARGEST_SHARED) {
    return { inside: MAX_INSIDE_8K, originals: MAX_ORIGINALS_8K, dropsExtra: dropsOlder, movesWithPictures: isWindowsOrLinux, loadsGently: false };
  }
  if (isChromeOnWindows && pixels > LARGEST_2K) {
    return { inside: MAX_INSIDE_4K, originals: MAX_ORIGINALS_4K, dropsExtra: true, movesWithPictures: true, loadsGently: true };
  }
  return { inside: MAX_INSIDE, originals: MAX_ORIGINALS, dropsExtra: isAndroid, movesWithPictures: false, loadsGently: false };
};
