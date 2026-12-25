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
export const isComputer = isWindowsOrLinux || (/^Mac/.test(navigator.platform) && !isAppleTouch);

/** Videos with more pixels than this use everything the device has for decoding. */
export const LARGEST_SHARED = isAppleTouch ? LARGEST_2K : LARGEST_4K;
/** Giving a decoder more than this at once makes phones miss refreshes of the screen. */
export const MAX_INSIDE = isAppleTouch ? 4 : 8;
/** Originals go back to the decoder quickly, because phones stop when too many are kept. */
export const MAX_ORIGINALS = isAppleTouch ? 3 : 6;

/** Chrome on Linux stops when ten pictures in 8K are kept, counting the ones still on their way out. */
export const MAX_INSIDE_8K = isWindowsOrLinux ? 4 : MAX_INSIDE;
export const MAX_ORIGINALS_8K = isWindowsOrLinux ? 3 : MAX_ORIGINALS;
/** So single pictures in 8K don't leave the next ones waiting in memory either. */
export const dropsExtra8K = isWindowsOrLinux;
/** Drawing the playhead between pictures made the browser miss refreshes in 8K, so there they move together. */
export const movesWith8K = isWindowsOrLinux;
