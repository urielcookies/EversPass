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

/** Large Android tablets ask for the computer version of pages, and then say they run Linux. */
const isAndroid = /Android/.test(navigator.userAgent) || (/Linux/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);

/** With few decoders to share, drawing the timeline made new clips wait seconds for their turn. */
export const addsBeforeDrawing = isAndroid;

export const LARGEST_4K = 4096 * 2304;
const LARGEST_2K = 2800 * 1600;

/** Videos with more pixels than this use everything the device has for decoding. */
export const LARGEST_SHARED = isAppleTouch ? LARGEST_2K : LARGEST_4K;
/** Giving a decoder more than this at once makes phones miss refreshes of the screen. */
export const MAX_INSIDE = isAppleTouch ? 4 : 8;
/** Originals go back to the decoder quickly, because phones stop when too many are kept. */
export const MAX_ORIGINALS = isAppleTouch ? 3 : 6;
