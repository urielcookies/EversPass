/** Devices that save power refresh the screen 30 times a second instead of 60, and this is how long that takes, in milliseconds. */
const SLOW_REFRESH = [29, 38] as const;
const REFRESHES = 24;
/** The part of them that has to be slow. Work in between also makes a few late. */
const MOST = 0.8;

const nextRefresh = (): Promise<number> => new Promise((resolve) => requestAnimationFrame(resolve));

/**
 * Whether the browser draws less often to save power, which people would notice as a video that isn't smooth.
 * Only ask while nothing plays, because a busy page can look the same. Null means nobody could tell.
 */
export const savesPower = async (isIdle: () => boolean = () => true): Promise<boolean | null> => {
  let slow = 0;
  let last = await nextRefresh();
  for (let count = 0; count < REFRESHES; count += 1) {
    const now = await nextRefresh();
    if (document.hidden || !isIdle()) {
      return null;
    }
    slow += now - last >= SLOW_REFRESH[0] && now - last <= SLOW_REFRESH[1] ? 1 : 0;
    last = now;
  }
  return slow / REFRESHES >= MOST;
};
