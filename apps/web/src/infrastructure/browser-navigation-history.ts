import { type NavigationHistory, type NavigationHistoryEntry, PATH_PARAM } from "@fdash-app/web-core";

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
    return { address: this.#address(), state: this.#window.history.state };
  }

  push(address: string, state: unknown): void {
    this.#window.history.pushState(state, "", address);
  }

  replace(address: string, state: unknown): void {
    // Other query parameters (a share the app still has to take) and the fragment stay with the
    // entry; only the folder parameter is the timeline's. The strings are joined as they are, so
    // the folder's encoding is never rewritten by a URL serialiser.
    const { search, hash } = this.#window.location;
    const [page = "/", query = ""] = address.split("?", 2);
    const own = pairs(query);
    // The folder parameter is the timeline's even when the address has none (the roots overview).
    const taken = new Set([PATH_PARAM, ...own.map(keyOf)]);
    const others = pairs(search.replace(/^\?/, "")).filter((pair) => !taken.has(keyOf(pair)));
    const joined = [...own, ...others].join("&");
    this.#window.history.replaceState(state, "", `${page}${joined === "" ? "" : `?${joined}`}${hash}`);
  }

  /** The address of the entry shown: the page and its query (`/?path=/media/Deep`). */
  #address(): string {
    return `${this.#window.location.pathname}${this.#window.location.search}`;
  }

  go(delta: -1 | 1): void {
    this.#window.history.go(delta);
  }

  onPop(listener: (entry: NavigationHistoryEntry) => void): () => void {
    const handle = (event: PopStateEvent) => listener({ address: this.#address(), state: event.state });
    this.#window.addEventListener("popstate", handle);
    return () => this.#window.removeEventListener("popstate", handle);
  }
}

/** An id for this page load; it only has to differ from earlier loads of the same history. */
function newLoadId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

function pairs(query: string): string[] {
  return query.split("&").filter((pair) => pair !== "");
}

function keyOf(pair: string): string {
  return pair.split("=", 1)[0] ?? "";
}
