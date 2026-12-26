/** Runs something after a while and answers how to take that back. */
export type Timer = (ms: number, run: () => void) => () => void;

/** The timers of a screen, which all end with it. */
export class Timers {
  readonly #timer: Timer;
  readonly #open = new Set<() => void>();
  readonly #named = new Set<string>();

  constructor(timer: Timer) {
    this.#timer = timer;
  }

  after(ms: number, run: () => void): () => void {
    const stop = this.#timer(ms, () => {
      this.#open.delete(stop);
      run();
    });
    this.#open.add(stop);
    return () => {
      this.#open.delete(stop);
      stop();
    };
  }

  /** As `after`, but nothing while the one before with this name still waits. */
  once(name: string, ms: number, run: () => void): void {
    if (this.#named.has(name)) return;
    this.#named.add(name);
    this.after(ms, () => {
      this.#named.delete(name);
      run();
    });
  }

  close(): void {
    for (const stop of this.#open) stop();
    this.#open.clear();
  }
}
