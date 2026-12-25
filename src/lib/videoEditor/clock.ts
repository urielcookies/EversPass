/** Small differences are closed little by little, and larger ones at once. */
const PULL = 0.03;
const MAX_DRIFT = 0.12;

/**
 * Follows the sound's clock, but evenly. On some phones that clock moves in jumps,
 * and pictures that follow it exactly would stutter.
 */
export class SteadyClock {
  private offset: number | null = null;
  private readings = 0;

  /** Both in seconds. The screen's time is when it refreshes, which is more even than when code runs. */
  read(soundTime: number, now: number): number {
    const offset = soundTime - now;
    if (this.offset === null || Math.abs(offset - this.offset) > MAX_DRIFT) {
      this.offset = offset;
      this.readings = 1;
    } else {
      // The first readings count the same, so it's right from the start
      this.readings += 1;
      this.offset += (offset - this.offset) * Math.max(PULL, 1 / this.readings);
    }
    return now + this.offset;
  }
}
