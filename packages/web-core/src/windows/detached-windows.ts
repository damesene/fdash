import type { DetachedTab, DetachedToApp } from "@fdash-app/contracts";
import type { OpenedWindow, WindowHost } from "../ports/window-host.ts";

/** How long a new window may take to show its tab; then it is closed and the tab stays where it is. */
export const DETACH_LIMIT_MS = 15_000;

/** Why a tab stayed in the app's window. */
export type DetachFailure =
  /** The environment opened no window. */
  | "blocked"
  /** The window was closed before it showed the tab. */
  | "closed"
  /** The window did not show the tab in time. */
  | "silent";

/** The app's window owns the truth about every tab, also of those shown elsewhere. */
export interface DetachedTabsOwner {
  /** The tab as it is now; `undefined` when it was closed meanwhile. */
  tab(tabId: string): DetachedTab | undefined;
  /** The window shows the tab: it leaves the strip and is kept as a detached one. */
  detached(tabId: string, windowId: string, tab: DetachedTab): void;
  stayed(tabId: string, why: DetachFailure): void;
  /** The window reports another file or place of its tab. */
  changed(windowId: string, tab: DetachedTab): void;
  /** Puts the tab back into the strip; `false` when there is no room for it, and the window stays. */
  attach(windowId: string, tab: DetachedTab): boolean;
  /** The user closed the window, and its tab with it. */
  closed(windowId: string): void;
  /** The app's window goes and its windows are closed: their tabs are tabs of the strip again. */
  returned(): void;
}

export interface DetachedWindowsDeps {
  readonly host: WindowHost;
  readonly owner: DetachedTabsOwner;
  readonly newId: () => string;
  /** Runs `action` after `delayMs`; the returned function cancels it. */
  readonly later: (action: () => void, delayMs: number) => () => void;
}

/** Where the tab is shown: in the app's window until the new window shows it. */
type Shown =
  | { readonly in: "app"; readonly tabId: string; readonly cancelLimit: () => void }
  | { readonly in: "window"; readonly tab: DetachedTab };

interface Entry {
  readonly window: OpenedWindow;
  shown: Shown;
}

/** The hand-over of tabs between the app's window and windows of their own (ADR-0038): none is lost or doubled. */
export class DetachedWindows {
  readonly #deps: DetachedWindowsDeps;
  readonly #entries = new Map<string, Entry>();
  readonly #stop: readonly (() => void)[];

  /** `returned`: windows whose tabs the app's window took back at its start; those still open close. */
  constructor(deps: DetachedWindowsDeps, returned: readonly string[] = []) {
    this.#deps = deps;
    this.#stop = [
      deps.host.onMessage((message) => this.#receive(message)),
      deps.host.onLeave(() => this.#closeAll()),
    ];
    for (const windowId of returned) deps.host.post({ type: "close", windowId });
  }

  /** Opens a window for a tab; the tab stays here until the window shows it. */
  detach(tabId: string): void {
    const { host, owner, newId, later } = this.#deps;
    if ([...this.#entries.values()].some(({ shown }) => shown.in === "app" && shown.tabId === tabId)) return;
    const windowId = newId();
    const window = host.open(windowId);
    if (window === undefined) {
      owner.stayed(tabId, "blocked");
      return;
    }
    const cancelLimit = later(() => {
      this.#close(windowId);
      owner.stayed(tabId, "silent");
    }, DETACH_LIMIT_MS);
    this.#entries.set(windowId, { window, shown: { in: "app", tabId, cancelLimit } });
    window.onClosed(() => this.#closedByUser(windowId));
  }

  /** Ends the hand-over: the windows close and nothing is heard of them any more. */
  close(): void {
    for (const stop of this.#stop) stop();
    this.#closeAll();
  }

  /** The app's window goes, and so do the others. It may come back as it was (the browser's Back). */
  #closeAll(): void {
    if (this.#entries.size === 0) return;
    for (const [windowId, { window }] of [...this.#entries]) {
      // Closed just before: its tab does not come back with those of the others.
      if (window.isClosed()) this.#closedByUser(windowId);
      else this.#close(windowId);
    }
    this.#deps.owner.returned();
  }

  #closedByUser(windowId: string): void {
    const shown = this.#forget(windowId)?.shown;
    if (shown?.in === "app") this.#deps.owner.stayed(shown.tabId, "closed");
    else if (shown !== undefined) this.#deps.owner.closed(windowId);
  }

  #receive(message: DetachedToApp): void {
    const { windowId } = message;
    const entry = this.#entries.get(windowId);
    // Of a window that another window of the app opened.
    if (entry === undefined) return;
    const { host, owner } = this.#deps;
    const { shown } = entry;
    const tab = shown.in === "app" ? owner.tab(shown.tabId) : shown.tab;
    if (tab === undefined) {
      // The tab was closed here before the window showed it.
      this.#close(windowId);
      return;
    }
    switch (message.type) {
      case "ready":
        host.post({ type: "tab", windowId, tab });
        return;
      case "shown":
        if (shown.in === "window") return;
        shown.cancelLimit();
        entry.shown = { in: "window", tab };
        owner.detached(shown.tabId, windowId, tab);
        return;
      case "changed":
        // Before `shown` the tab in the strip is the one that counts.
        if (shown.in === "app") return;
        entry.shown = { in: "window", tab: message.tab };
        owner.changed(windowId, message.tab);
        return;
      case "attach":
        if (shown.in === "app") return;
        if (owner.attach(windowId, message.tab)) this.#close(windowId);
        else host.post({ type: "full", windowId });
        return;
    }
  }

  #close(windowId: string): void {
    this.#forget(windowId)?.window.close();
  }

  #forget(windowId: string): Entry | undefined {
    const entry = this.#entries.get(windowId);
    if (entry?.shown.in === "app") entry.shown.cancelLimit();
    this.#entries.delete(windowId);
    return entry;
  }
}
