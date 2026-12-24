interface Turn {
  readonly uses: readonly string[];
  readonly begin: () => Promise<void>;
}

/**
 * Runs at most `limit` tasks at a time, and never two that use the same thing, so one that hangs keeps
 * a single turn busy, however many wait for it. The others begin in the order they came as they can.
 */
export class Turns {
  readonly #limit: number;
  readonly #running = new Set<Turn>();
  #waiting: readonly Turn[] = [];

  constructor(limit: number) {
    this.#limit = limit;
  }

  run<T>(uses: readonly string[], task: () => Promise<T>): Promise<T> {
    return new Promise((resolve, reject) => {
      this.#waiting = [...this.#waiting, { uses, begin: () => task().then(resolve, reject) }];
      this.#beginNext();
    });
  }

  #beginNext(): void {
    for (const turn of this.#waiting) {
      if (this.#running.size >= this.#limit) return;
      if ([...this.#running].some(({ uses }) => uses.some((one) => turn.uses.includes(one)))) continue;
      this.#waiting = this.#waiting.filter((other) => other !== turn);
      this.#running.add(turn);
      void turn.begin().then(() => {
        this.#running.delete(turn);
        this.#beginNext();
      });
    }
  }
}
