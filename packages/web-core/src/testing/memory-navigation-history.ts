import type { NavigationHistory, NavigationHistoryEntry } from "../ports/navigation-history.ts";

/**
 * `NavigationHistory` in memory, behaving like a browser's session history: moves are reported
 * later, when `settle` delivers them, and a move past either end does nothing and reports
 * nothing. For tests, and for environments without a history of their own.
 */
export class MemoryNavigationHistory implements NavigationHistory {
  readonly loadId: string;
  #entries: NavigationHistoryEntry[];
  #index: number;
  readonly #moves: number[] = [];
  readonly #listeners = new Set<(entry: NavigationHistoryEntry) => void>();

  constructor(
    options: { readonly loadId?: string; readonly entries?: readonly NavigationHistoryEntry[] } = {},
  ) {
    this.loadId = options.loadId ?? "load-1";
    this.#entries = [...(options.entries ?? [{ address: "/", state: undefined }])];
    this.#index = this.#entries.length - 1;
  }

  current(): NavigationHistoryEntry {
    const entry = this.#entries[this.#index];
    if (entry === undefined) throw new Error("MemoryNavigationHistory has no current entry");
    return entry;
  }

  push(address: string, state: unknown): void {
    this.#entries = [...this.#entries.slice(0, this.#index + 1), { address, state }];
    this.#index += 1;
  }

  replace(address: string, state: unknown): void {
    this.#entries[this.#index] = { address, state };
  }

  go(delta: -1 | 1): void {
    this.#moves.push(delta);
  }

  onPop(listener: (entry: NavigationHistoryEntry) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /** The user presses Back. */
  back(): void {
    this.go(-1);
  }

  /** The user presses Forward. */
  forward(): void {
    this.go(1);
  }

  /** Delivers the moves started so far, and the ones their listeners start, in order. */
  settle(): void {
    for (let move = this.#moves.shift(); move !== undefined; move = this.#moves.shift()) {
      const index = this.#index + move;
      if (index < 0 || index >= this.#entries.length) continue;
      this.#index = index;
      const entry = this.current();
      for (const listener of [...this.#listeners]) listener(entry);
    }
  }

  /** Every entry, oldest first, and the position of the current one. */
  snapshot(): { readonly entries: readonly NavigationHistoryEntry[]; readonly index: number } {
    return { entries: [...this.#entries], index: this.#index };
  }

  /** A new page load on the current entry (a reload): the entries stay, listeners do not. */
  reload(loadId: string): MemoryNavigationHistory {
    const next = new MemoryNavigationHistory({ loadId, entries: this.#entries });
    next.#index = this.#index;
    return next;
  }
}
