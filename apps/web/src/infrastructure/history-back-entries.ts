/** Marks the history entries fdash adds (`history.state`), so a reload or another tool can tell. */
const MARKER = "fdashBackEntry";

interface BackEntry {
  readonly id: number;
  readonly onBack: () => void;
}

/** The parts of `window` the back entries use (a fake in tests). */
export interface HistoryWindow {
  readonly history: Pick<History, "pushState" | "back" | "state">;
  addEventListener(type: "popstate", listener: () => void): void;
  removeEventListener(type: "popstate", listener: () => void): void;
}

/**
 * `Platform.pushBackEntry` over the History API: each entry is a `pushState` of the same URL. A
 * `popstate` uses the newest entry (runs its `onBack`); removing an entry that is still the newest
 * goes back over it, and the `popstate` that causes is not a user's back. So no entry stays behind
 * when selection mode ends another way (Escape, the last item toggled off).
 */
export class HistoryBackEntries {
  readonly #window: HistoryWindow;
  #entries: BackEntry[] = [];
  #nextId = 1;
  /** `popstate` events caused by removing entries, not by the user. */
  #ownPops = 0;

  constructor(window: HistoryWindow) {
    this.#window = window;
  }

  push(onBack: () => void): () => void {
    if (this.#entries.length === 0) this.#window.addEventListener("popstate", this.#pop);
    const id = this.#nextId;
    this.#nextId += 1;
    const state: unknown = this.#window.history.state;
    const base = typeof state === "object" && state !== null ? state : {};
    this.#window.history.pushState({ ...base, [MARKER]: id }, "");
    this.#entries.push({ id, onBack });
    return () => this.#remove(id);
  }

  #remove(id: number): void {
    const index = this.#entries.findIndex((entry) => entry.id === id);
    if (index < 0) return;
    this.#entries.splice(index, 1);
    this.#ownPops += 1;
    this.#window.history.back();
  }

  readonly #pop = (): void => {
    if (this.#ownPops > 0) {
      this.#ownPops -= 1;
    } else {
      this.#entries.pop()?.onBack();
    }
    if (this.#entries.length === 0 && this.#ownPops === 0) {
      this.#window.removeEventListener("popstate", this.#pop);
    }
  };
}
