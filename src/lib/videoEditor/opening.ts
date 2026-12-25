/** By then a decoder is open, even when its first picture takes longer. */
const LONGEST_OPENING_MS = 400;
/** A decoder that got stuck can't keep the others waiting forever. */
const LONGEST_WAIT_MS = 8_000;

/** Lets one in at a time. It gives back how to let the next one in. */
const createDoor = (longestMs: number) => {
  let last: Promise<void> = Promise.resolve();
  return async (): Promise<() => void> => {
    const before = last;
    let end = () => {};
    last = new Promise<void>((resolve) => {
      end = resolve;
    });
    let timer: number | undefined;
    const giveUp = new Promise<void>((resolve) => {
      timer = window.setTimeout(resolve, longestMs);
    });
    await Promise.race([before, giveUp]);
    window.clearTimeout(timer);
    return end;
  };
};

/**
 * Waits until no other decoder is opening. Call what this gives back when the first picture is out.
 * Some Android tablets fail when two open at the same moment, and then no video opens until the browser restarts.
 */
export const takeOpening = createDoor(LONGEST_OPENING_MS);

const takeLoan = createDoor(LONGEST_WAIT_MS);
const lenders = new Set<() => void>();
let lent = 0;
let waiting = 0;
let returned: (() => void)[] = [];
let asked: (() => void)[] = [];
let lastStill: Promise<void> = Promise.resolve();

/** Whether something else needs the decoder that is lent, so long work should stop for a moment. */
export const isDecoderWanted = (): boolean => waiting > 0;

/** Waits until something else needs the decoder that is lent. */
export const waitUntilWanted = (): Promise<void> => (waiting > 0 ? Promise.resolve() : new Promise((resolve) => asked.push(resolve)));

const ask = (): void => {
  waiting += 1;
  const resolves = asked;
  asked = [];
  resolves.forEach((resolve) => resolve());
};

/** How many the preview has to do without. */
export const countLent = (): number => lent;

/** Calls back when a decoder is lent, to close one. Gives back how to stop. */
export const onDecoderLent = (makeRoom: () => void): (() => void) => {
  lenders.add(makeRoom);
  return () => lenders.delete(makeRoom);
};

/** Waits until something that was lent comes back. */
export const waitForReturn = async (): Promise<void> => {
  ask();
  await new Promise<void>((resolve) => returned.push(resolve));
  waiting -= 1;
};

/** Keeps background work from taking the decoder until a picture somebody waits for is there. */
export const protectStill = (still: Promise<unknown>): void => {
  lastStill = still.then(
    () => undefined,
    () => undefined,
  );
};

const lend = (count: number): (() => void) => {
  lent += count;
  lenders.forEach((makeRoom) => makeRoom());
  return () => {
    lent -= count;
    const resolves = returned;
    returned = [];
    resolves.forEach((resolve) => resolve());
  };
};

/** Making a video takes as much of the device as a decoder. Call what this gives back when it's done. */
export const lendToEncoder = (): (() => void) => lend(1);

export interface DecoderLoan {
  /** Call it when the first picture is out. */
  endOpening: () => void;
  giveBack: () => void;
}

/**
 * For work besides the preview, which opens a decoder of its own. The size is how many it counts as.
 * Patient work doesn't ask others to stop.
 */
export const borrowDecoder = async (size: number, isPatient = false): Promise<DecoderLoan> => {
  if (!isPatient) {
    ask();
  }
  const endLoan = await takeLoan();
  waiting -= isPatient ? 0 : 1;
  await lastStill;
  const takeBack = lend(size);
  const endOpening = await takeOpening();
  return {
    endOpening,
    giveBack: () => {
      endOpening();
      takeBack();
      endLoan();
    },
  };
};

/** Goes through pictures from the library, which opens a decoder as soon as it's asked for them. */
export async function* readPictures<T>(
  size: number,
  getPictures: () => AsyncGenerator<T, void, unknown>,
  isPatient = false,
): AsyncGenerator<T, void, unknown> {
  const { endOpening, giveBack } = await borrowDecoder(size, isPatient);
  const pictures = getPictures();
  try {
    let next = await pictures.next();
    endOpening();
    while (!next.done) {
      yield next.value;
      next = await pictures.next();
    }
  } finally {
    await pictures.return();
    giveBack();
  }
}
