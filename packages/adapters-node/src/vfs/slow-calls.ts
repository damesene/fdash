/**
 * A call this long is slow. Handing a call to a thread costs about 0.1 ms, so from here on waiting for
 * the disk is what takes the time and a synchronous call saves less than a tenth of it, while an
 * asynchronous listing can ask for several items at once.
 */
const SLOW_MS = 1;
/** A call this long delays a cancel or the progress so that a user notices it. */
const VERY_SLOW_MS = 100;
const VERY_SLOW_POINTS = 8;
/** Points within `WINDOW` calls that show a slow disk: a quarter of them slow, or two very slow. */
const LIMIT = 16;
const WINDOW = 64;

/**
 * Watches how long the calls to one root take and tells when it is a slow one (a network folder, a
 * disk that is overloaded or sleeps again and again). One long call alone, as a disk makes when it
 * wakes up or writes out its cache, does not count as that. The answer never changes back: a job ends,
 * and the next one measures anew.
 */
export class SlowCalls {
  #calls = 0;
  #points = 0;
  #slow = false;

  get slow(): boolean {
    return this.#slow;
  }

  /** Counts a call of `ms`; true when it is the one that shows that the root is slow. */
  took(ms: number): boolean {
    this.#calls += 1;
    if (ms >= SLOW_MS) this.#points += ms >= VERY_SLOW_MS ? VERY_SLOW_POINTS : 1;
    if (this.#points >= LIMIT && !this.#slow) {
      this.#slow = true;
      return true;
    }
    if (this.#calls === WINDOW) {
      this.#calls = 0;
      this.#points = 0;
    }
    return false;
  }
}
