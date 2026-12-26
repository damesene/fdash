import type { CarriedJob, DetachedTab, DetachedToApp, TabLuggage } from "@fdash-app/contracts";
import type { OpenedWindow, WindowHost } from "../ports/window-host.ts";
import { NO_LUGGAGE, type TabCarrier } from "./tab-carrier.ts";

/** How long a new window may take to show its tab; then it is closed and the tab stays where it is. */
export const DETACH_LIMIT_MS = 15_000;
/** How long a window that took the tab at the last moment may take to draw it. */
export const DRAWN_LATE_MS = 5_000;

/**
 * How long the app's window must outlive a window of its own for that one to count as closed by the user. When
 * the browser or the desktop app quits, all windows go within moments, in any order, and the tab must stay.
 */
export const CLOSED_AFTER_MS = 1_000;

/** Why a tab stayed in the app's window. */
export type DetachFailure =
  /** The environment opened no window. */
  | "blocked"
  /** The window was closed before it showed the tab. */
  | "closed"
  /** The window did not show the tab in time. */
  | "silent"
  /** The plugin of the tab did not answer everything in time, or was not reached. */
  | "busy"
  /** The window cannot show this tab (another version of fdash). */
  | "refused";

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
  attach(windowId: string, tab: DetachedTab, luggage: TabLuggage): boolean;
  /** The user closed the window, and its tab with it. */
  closed(windowId: string): void;
  /** The app's window goes and its windows are closed: their tabs are tabs of the strip again. */
  returned(): void;
  /** The jobs that belong to the windows now: those ask about them. */
  jobsElsewhere(jobIds: ReadonlySet<string>): void;
}

export interface DetachedWindowsDeps {
  readonly host: WindowHost;
  readonly owner: DetachedTabsOwner;
  readonly carrier: Pick<TabCarrier, "pack" | "stay" | "release">;
  readonly newId: () => string;
  /** Milliseconds since the epoch. */
  readonly now: () => number;
  /** Runs `action` after `delayMs`; the returned function cancels it. */
  readonly later: (action: () => void, delayMs: number) => () => void;
}

/** Where the tab is shown: in the app's window until the new window shows it. */
type Shown =
  | { readonly in: "app"; readonly tabId: string; luggage?: Promise<TabLuggage | undefined> }
  | { readonly in: "window"; readonly tab: DetachedTab };

interface Entry {
  readonly window: OpenedWindow;
  /** Until when a new window may take the tab. */
  readonly until: number;
  shown: Shown;
  jobs: readonly CarriedJob[];
  /** Stops what waits for the window: the limit to show the tab, or the time after it was closed. */
  cancelWait: () => void;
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
    const { host, owner, newId, later, now } = this.#deps;
    if ([...this.#entries.values()].some(({ shown }) => shown.in === "app" && shown.tabId === tabId)) return;
    const windowId = newId();
    const window = host.open(windowId);
    if (window === undefined) {
      owner.stayed(tabId, "blocked");
      return;
    }
    const cancelWait = later(() => {
      this.#close(windowId);
      this.#stayed(tabId, "silent");
    }, DETACH_LIMIT_MS + DRAWN_LATE_MS);
    const until = now() + DETACH_LIMIT_MS;
    this.#entries.set(windowId, { window, until, shown: { in: "app", tabId }, jobs: [], cancelWait });
    window.onClosed(() => this.#closed(windowId));
  }

  /** Ends the hand-over: the windows close and nothing is heard of them any more. */
  close(): void {
    for (const stop of this.#stop) stop();
    this.#closeAll();
  }

  /** The app's window goes, and so do the others. It may come back as it was (the browser's Back). */
  #closeAll(): void {
    if (this.#entries.size === 0) return;
    for (const [windowId, { shown }] of [...this.#entries]) {
      this.#close(windowId);
      if (shown.in === "app") this.#deps.carrier.stay(shown.tabId);
    }
    this.#deps.owner.returned();
    this.#jobsChanged();
  }

  /** A window is gone. Its tab is closed only when this window is still there a moment later. */
  #closed(windowId: string): void {
    const entry = this.#entries.get(windowId);
    if (entry === undefined) return;
    const { shown } = entry;
    if (shown.in === "app") {
      this.#forget(windowId);
      this.#stayed(shown.tabId, "closed");
      return;
    }
    entry.cancelWait = this.#deps.later(() => {
      this.#forget(windowId);
      this.#deps.owner.closed(windowId);
      this.#jobsChanged();
    }, CLOSED_AFTER_MS);
  }

  /** Nothing to say of a tab that the user closed meanwhile. */
  #stayed(tabId: string, why: DetachFailure): void {
    this.#deps.carrier.stay(tabId);
    if (this.#deps.owner.tab(tabId) !== undefined) this.#deps.owner.stayed(tabId, why);
  }

  #receive(message: DetachedToApp): void {
    const { windowId } = message;
    const entry = this.#entries.get(windowId);
    // Of a window that another window of the app opened.
    if (entry === undefined) return;
    const { host, owner, carrier, now } = this.#deps;
    const { shown } = entry;
    const tab = shown.in === "app" ? owner.tab(shown.tabId) : shown.tab;
    if (tab === undefined) {
      // The tab was closed here before the window showed it.
      this.#close(windowId);
      return;
    }
    switch (message.type) {
      case "ready":
        if (shown.in === "app") void this.#send(windowId, entry, shown);
        else {
          const luggage = { ...NO_LUGGAGE, jobs: [...entry.jobs] };
          host.post({ type: "tab", windowId, tab, luggage, until: now() + DETACH_LIMIT_MS });
        }
        return;
      case "shown":
        if (shown.in === "window") return;
        entry.cancelWait();
        entry.shown = { in: "window", tab };
        carrier.release(shown.tabId);
        owner.detached(shown.tabId, windowId, tab);
        this.#jobsChanged();
        return;
      case "changed":
        // Before `shown` the tab in the strip is the one that counts.
        if (shown.in === "app") return;
        entry.shown = { in: "window", tab: message.tab };
        owner.changed(windowId, message.tab);
        return;
      case "jobs":
        entry.jobs = message.jobs;
        this.#jobsChanged();
        return;
      case "attach":
        if (shown.in === "app") {
          // The window gives the tab up before it showed it.
          this.#close(windowId);
          this.#stayed(shown.tabId, "refused");
          return;
        }
        // This window was busy, and the other one goes on with the tab.
        if (now() > message.until) return;
        if (owner.attach(windowId, message.tab, message.luggage)) {
          this.#close(windowId);
          this.#jobsChanged();
        } else host.post({ type: "full", windowId });
        return;
    }
  }

  /** Sends the tab with what goes with it, once its plugin has answered everything. */
  async #send(windowId: string, entry: Entry, shown: Extract<Shown, { in: "app" }>): Promise<void> {
    const { host, owner, carrier } = this.#deps;
    const { tabId } = shown;
    host.post({ type: "soon", windowId });
    shown.luggage ??= carrier.pack(tabId);
    const luggage = await shown.luggage;
    if (this.#entries.get(windowId) !== entry) {
      // Closed meanwhile.
      carrier.stay(tabId);
      return;
    }
    const tab = owner.tab(tabId);
    if (luggage === undefined || tab === undefined) {
      this.#close(windowId);
      this.#stayed(tabId, "busy");
      return;
    }
    entry.jobs = luggage.jobs;
    host.post({ type: "tab", windowId, tab, luggage, until: entry.until });
  }

  #jobsChanged(): void {
    const inWindows = [...this.#entries.values()].filter(({ shown }) => shown.in === "window");
    this.#deps.owner.jobsElsewhere(new Set(inWindows.flatMap(({ jobs }) => jobs.map(({ id }) => id))));
  }

  #close(windowId: string): void {
    this.#forget(windowId)?.window.close();
  }

  #forget(windowId: string): Entry | undefined {
    const entry = this.#entries.get(windowId);
    entry?.cancelWait();
    this.#entries.delete(windowId);
    return entry;
  }
}
