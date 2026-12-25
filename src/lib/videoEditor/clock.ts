/** Small differences are closed little by little, and larger ones at once. */
const PULL = 0.06;
const MAX_DRIFT = 0.12;

/**
 * Follows the sound's clock, but evenly. On some phones that clock moves in jumps,
 * and pictures that follow it exactly would stutter.
 */
export class SteadyClock {
  private offset: number | null = null;

  read(soundTime: number): number {
    const now = performance.now() / 1000;
    const offset = soundTime - now;
    if (this.offset === null || Math.abs(offset - this.offset) > MAX_DRIFT) {
      this.offset = offset;
    } else {
      this.offset += (offset - this.offset) * PULL;
    }
    return now + this.offset;
  }
}
