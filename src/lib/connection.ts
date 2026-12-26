interface NetworkInformation {
  effectiveType?: string;
  saveData?: boolean;
}

const readIsSlow = (): boolean => {
  if (typeof navigator === 'undefined') {
    return false;
  }
  const { connection } = navigator as Navigator & { connection?: NetworkInformation };
  return Boolean(connection?.saveData) || ['slow-2g', '2g', '3g'].includes(connection?.effectiveType ?? '');
};

/** Decided once, so pictures already on screen aren't loaded again in another size. Unknown on iPhones. */
export const isSlowConnection = readIsSlow();

/** Small squares on a phone look nearly the same with the smaller copy. */
export const canUseSmallPictures =
  isSlowConnection && typeof window !== 'undefined' && window.matchMedia('(max-width: 767px)').matches;
