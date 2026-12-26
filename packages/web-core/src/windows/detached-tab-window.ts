import type { AppToDetached, CarriedJob, DetachedTab, TabLuggage } from "@fdash-app/contracts";
import type { WindowOwnerLink } from "../ports/window-host.ts";

/** How long an app's window that is there may take to answer. */
export const OWNER_LIMIT_MS = 2_000;
/** How long this window then still waits to be closed by one that took the tab at the last moment. */
export const TAKEN_LATE_MS = 1_000;
/** How long the window then still waits for its tab before it closes, where the browser lets it. */
export const TAB_LIMIT_MS = 13_000;

/** What the user is told in the window. */
export type DetachedNotice =
  /** The tab's panel is full, so it cannot go back. */
  | "full"
  /** The window has no tab: the browser opened it again, or its address was kept. */
  | "empty"
  /** The app's window is gone (it crashed): nobody takes the tab. */
  | "alone";

export interface DetachedTabWindowDeps {
  readonly link: WindowOwnerLink;
  /** The tab to show; once per load of the window. */
  readonly show: (tab: DetachedTab, luggage: TabLuggage) => void;
  readonly notice: (notice: DetachedNotice) => void;
  /** Milliseconds since the epoch. */
  readonly now: () => number;
  /** Runs `action` after `delayMs`; the returned function cancels it. */
  readonly later: (action: () => void, delayMs: number) => () => void;
}

/** A window with one tab: the other end of `DetachedWindows`, which owns the tab. */
export class DetachedTabWindow {
  readonly #deps: DetachedTabWindowDeps;
  readonly #stop: () => void;
  #shown = false;
  /** Waits for the answer to `ready` or `attach`. */
  #cancelWait: () => void;

  constructor(deps: DetachedTabWindowDeps) {
    this.#deps = deps;
    const { link, later } = deps;
    this.#stop = link.onMessage((message) => this.#receive(message));
    // Without an answer there is no tab for it: a window the browser restored, or an address kept by hand.
    this.#cancelWait = later(() => this.#isEmpty(), OWNER_LIMIT_MS);
    link.post({ type: "ready", windowId: link.windowId });
  }

  /** The tab is on screen. */
  shown(): void {
    const { link } = this.#deps;
    link.post({ type: "shown", windowId: link.windowId });
  }

  changed(tab: DetachedTab): void {
    const { link } = this.#deps;
    link.post({ type: "changed", windowId: link.windowId, tab });
  }

  /** The jobs that belong to this window, all of them. */
  jobs(jobs: readonly CarriedJob[]): void {
    const { link } = this.#deps;
    link.post({ type: "jobs", windowId: link.windowId, jobs: [...jobs] });
  }

  /** Asks the app's window to take the tab; it then closes this one. One that is busy for longer leaves the tab here. */
  attach(tab: DetachedTab, luggage: TabLuggage): void {
    const { link, notice, now } = this.#deps;
    this.#wait(() => notice("alone"), OWNER_LIMIT_MS + TAKEN_LATE_MS);
    link.post({ type: "attach", windowId: link.windowId, tab, luggage, until: now() + OWNER_LIMIT_MS });
  }

  /** Closes the window, and its tab with it. */
  close(): void {
    this.#deps.link.close();
  }

  /** Listens no more. */
  dispose(): void {
    this.#stop();
    this.#cancelWait();
  }

  #receive(message: AppToDetached): void {
    const { link, show, notice, later, now } = this.#deps;
    switch (message.type) {
      case "soon":
        if (this.#shown) return;
        this.#cancelWait();
        this.#cancelWait = later(() => this.#isEmpty(), TAB_LIMIT_MS);
        return;
      case "tab":
        // Too late: the tab stayed in the app's window, which closes this one.
        if (now() > message.until) return;
        this.#cancelWait();
        if (this.#shown) return;
        this.#shown = true;
        show(message.tab, message.luggage);
        return;
      case "full":
        this.#cancelWait();
        notice("full");
        return;
      case "close":
        // Its owner, if it lives, answers with the tab: then the window stays.
        this.#wait(() => link.close());
        link.post({ type: "ready", windowId: link.windowId });
        return;
    }
  }

  #isEmpty(): void {
    const { link, notice, later } = this.#deps;
    notice("empty");
    this.#cancelWait = later(() => link.close(), TAB_LIMIT_MS);
  }

  #wait(giveUp: () => void, limitMs = OWNER_LIMIT_MS): void {
    this.#cancelWait();
    this.#cancelWait = this.#deps.later(giveUp, limitMs);
  }
}
