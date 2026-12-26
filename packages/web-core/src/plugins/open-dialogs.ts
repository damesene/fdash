import type { Schedule } from "../screens/outbox.ts";

/**
 * What the plugins of a window ask the user now, a preview, a form or a question, and what may still lead to one: a tab does not
 * leave the window from under it (ADR-0038, amendment of 2026-12-26).
 */
export class OpenDialogs {
  readonly #schedule: Schedule;
  readonly #open = new Set<unknown>();
  readonly #listeners = new Set<() => void>();

  constructor(schedule: Schedule) {
    this.#schedule = schedule;
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  get isNone(): boolean {
    return this.#open.size === 0;
  }

  /** A dialog, by a name of its own, is open or not. */
  set(dialog: string, isOpen: boolean): void {
    this.#put(dialog, isOpen);
  }

  /** `work` may open a dialog, which it says before it ends. */
  async during<T>(work: Promise<T>): Promise<T> {
    this.#put(work, true);
    try {
      return await work;
    } finally {
      this.#put(work, false);
    }
  }

  /** Waits until nothing is asked; `false`: that took longer than `limitMs`. */
  whenNone(limitMs: number): Promise<boolean> {
    if (this.isNone) return Promise.resolve(true);
    return new Promise((resolve) => {
      const end = (isNone: boolean) => {
        cancel();
        stop();
        resolve(isNone);
      };
      const cancel = this.#schedule(limitMs, () => end(false));
      const stop = this.subscribe(() => {
        if (this.isNone) end(true);
      });
    });
  }

  #put(what: unknown, isOpen: boolean): void {
    if (this.#open.has(what) === isOpen) return;
    if (isOpen) this.#open.add(what);
    else this.#open.delete(what);
    for (const listener of [...this.#listeners]) listener();
  }
}
