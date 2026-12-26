/** Openings in a row that ended with an error before fdash stops and asks the user. */
const MOST = 4;
/** The wait grows with every opening, up to so many times the first one. */
const LONGEST = 8;

/** How often a screen was opened in a row without lasting. */
export class Attempts {
  #count = 0;

  /** One more is needed; answers how long to wait for it, when `ms` is the first wait. */
  next(ms: number): number {
    this.#count += 1;
    return ms * Math.min(this.#count, LONGEST);
  }

  get isTooMany(): boolean {
    return this.#count > MOST;
  }

  /** It lasted, or the user wants to try. */
  reset(): void {
    this.#count = 0;
  }
}
