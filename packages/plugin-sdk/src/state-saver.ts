import type { ViewState } from "@fdash-app/contracts";

/** A page's state is worked out and sent at most this often: a scroll changes it many times a second. */
export const SAVE_STATE_INTERVAL_MS = 300;

/** The timers of the page's window; without them every change is sent at once. */
export interface SaverTimers {
  readonly setTimeout?: ((handler: () => void, ms: number) => unknown) | undefined;
}

/**
 * Sends a page's view state to fdash: the first change at once, those that follow at most every
 * {@link SAVE_STATE_INTERVAL_MS}, the last one always, and none that says what fdash has already.
 */
export class StateSaver {
  readonly #timers: SaverTimers;
  readonly #send: (state: ViewState) => void;
  /** The JSON text of what fdash has. */
  #sent: string;
  #next: (() => ViewState) | undefined;
  #waiting = false;

  constructor(timers: SaverTimers, send: (state: ViewState) => void, state: ViewState | undefined) {
    this.#timers = timers;
    this.#send = send;
    this.#sent = JSON.stringify(state ?? null);
  }

  /** `state` answers what to save; it is asked once, when its turn comes. */
  save(state: () => ViewState): void {
    this.#next = state;
    if (!this.#waiting) this.flush();
  }

  /** Sends what waits now: the page may be gone in a moment. */
  flush(): void {
    const next = this.#next;
    this.#next = undefined;
    if (next === undefined) return;
    if (!this.#waiting && this.#timers.setTimeout !== undefined) {
      this.#waiting = true;
      this.#timers.setTimeout(() => {
        this.#waiting = false;
        this.flush();
      }, SAVE_STATE_INTERVAL_MS);
    }
    const state = next();
    const text = JSON.stringify(state);
    if (text === this.#sent) return;
    this.#sent = text;
    this.#send(state);
  }

  /** The page shows another file: fdash has no state for it, and what waits is of the last one. */
  reset(): void {
    this.#next = undefined;
    this.#sent = "null";
  }
}
