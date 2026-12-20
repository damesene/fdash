import type { NavigationHistory, NavigationHistoryEntry } from "@fdash/web-core";

/** The parts of `window` the history uses (a fake in tests). */
export interface HistoryWindow {
  readonly history: Pick<History, "pushState" | "replaceState" | "go" | "state">;
  readonly location: Pick<Location, "pathname" | "search" | "hash">;
  addEventListener(type: "popstate", listener: (event: PopStateEvent) => void): void;
  removeEventListener(type: "popstate", listener: (event: PopStateEvent) => void): void;
}

/**
 * `NavigationHistory` over the browser's History API: entries are `pushState` and `replaceState`
 * calls on the page's own origin, moves are `history.go`, and `popstate` reports every move (the
 * Back and Forward buttons, mouse buttons, a phone's system back).
 */
export class BrowserNavigationHistory implements NavigationHistory {
  readonly loadId: string;
  readonly #window: HistoryWindow;

  constructor(window: HistoryWindow, loadId: string = newLoadId()) {
    this.#window = window;
    this.loadId = loadId;
  }

  current(): NavigationHistoryEntry {
    return { address: this.#window.location.pathname, state: this.#window.history.state };
  }

  push(address: string, state: unknown): void {
    this.#window.history.pushState(state, "", address);
  }

  replace(address: string, state: unknown): void {
    // The query (a share the app still has to take) and the fragment stay with the entry.
    const { search, hash } = this.#window.location;
    this.#window.history.replaceState(state, "", `${address}${search}${hash}`);
  }

  go(delta: -1 | 1): void {
    this.#window.history.go(delta);
  }

  onPop(listener: (entry: NavigationHistoryEntry) => void): () => void {
    const handle = (event: PopStateEvent) =>
      listener({ address: this.#window.location.pathname, state: event.state });
    this.#window.addEventListener("popstate", handle);
    return () => this.#window.removeEventListener("popstate", handle);
  }
}

/** An id for this page load; it only has to differ from earlier loads of the same history. */
function newLoadId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}
