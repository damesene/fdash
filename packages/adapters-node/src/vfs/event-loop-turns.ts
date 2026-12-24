/** How long synchronous calls may hold the event loop before everything else gets its turn. */
const TURN_MS = 10;

/**
 * Lets the event loop run between synchronous calls. While they follow each other, promises alone
 * never let it run: no heartbeat, no progress, no cancel message. One instance serves the whole
 * process, whatever the number of roots.
 */
export class EventLoopTurns {
  readonly #now: () => number;
  #since: number;
  #passing: Promise<void> | undefined;

  constructor(now: () => number) {
    this.#now = now;
    this.#since = now();
  }

  /** Whether the calls since the last turn took long enough that the next one has to wait. */
  due(): boolean {
    return this.#now() - this.#since >= TURN_MS;
  }

  /** Resolves after timers and messages had their turn; callers that wait together share one. */
  pass(): Promise<void> {
    this.#passing ??= new Promise((resolve) => {
      setImmediate(() => {
        this.#passing = undefined;
        this.#since = this.#now();
        resolve();
      });
    });
    return this.#passing;
  }
}
