import type { FrameRect } from "@fdash-app/ui-kit";
import {
  type FrameKey,
  type KeeperLimits,
  type KeeperState,
  keepFrames,
  type LiveFrame,
  NO_FRAMES,
} from "@fdash-app/web-core";

export interface DeskState {
  readonly keeper: KeeperState;
  /** Where each tab's page belongs; the last place stays while nothing shows the tab. */
  readonly rects: ReadonlyMap<string, FrameRect>;
  /** Frames whose page did not start (ids of `LiveFrame`). */
  readonly failed: ReadonlySet<number>;
}

const sameRect = (a: FrameRect | undefined, b: FrameRect) =>
  a !== undefined && a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;

/**
 * Where the frame layer and the views that show a page meet (ADR-0038): a view draws a `FrameSlot`
 * for its tab and never the frame itself, the `FrameLayer` draws the frames web-core keeps
 * (`keepFrames`) at the slots' places. One per window.
 */
export class FrameDesk {
  readonly #limits: KeeperLimits;
  readonly #listeners = new Set<() => void>();
  readonly #focusLeave = new Map<string, () => void>();
  #state: DeskState = { keeper: NO_FRAMES, rects: new Map(), failed: new Set() };

  constructor(limits: KeeperLimits) {
    this.#limits = limits;
  }

  readonly getState = (): DeskState => this.#state;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  /** The tabs with a page: those on screen and all open ones. */
  keep(shown: readonly FrameKey[], open: readonly FrameKey[]): void {
    const keeper = keepFrames(this.#state.keeper, { type: "tabs", shown, open }, this.#limits);
    const tabs = new Set([...shown, ...open].map((key) => key.tabId));
    const rects = new Map([...this.#state.rects].filter(([tabId]) => tabs.has(tabId)));
    this.#set({ keeper, rects, failed: this.#stillLive(keeper) });
  }

  /** Loads the tab's page again. */
  retry(tabId: string): void {
    const keeper = keepFrames(this.#state.keeper, { type: "retry", tabId }, this.#limits);
    this.#set({ ...this.#state, keeper, failed: this.#stillLive(keeper) });
  }

  /** A slot says where the page of its tab belongs. */
  place(tabId: string, rect: FrameRect): void {
    if (sameRect(this.#state.rects.get(tabId), rect)) return;
    this.#set({ ...this.#state, rects: new Map(this.#state.rects).set(tabId, rect) });
  }

  setFailed(frame: LiveFrame, failed: boolean): void {
    if (this.#state.failed.has(frame.id) === failed) return;
    const ids = new Set(this.#state.failed);
    if (failed) ids.add(frame.id);
    else ids.delete(frame.id);
    this.#set({ ...this.#state, failed: ids });
  }

  /** What a page's handing back of the focus does, set by the view that shows its tab. */
  onFocusLeave(tabId: string, focus: () => void): () => void {
    this.#focusLeave.set(tabId, focus);
    return () => {
      if (this.#focusLeave.get(tabId) === focus) this.#focusLeave.delete(tabId);
    };
  }

  leaveFocus(tabId: string): void {
    this.#focusLeave.get(tabId)?.();
  }

  #stillLive(keeper: KeeperState): ReadonlySet<number> {
    const live = new Set(keeper.frames.map((frame) => frame.id));
    return new Set([...this.#state.failed].filter((id) => live.has(id)));
  }

  #set(state: DeskState): void {
    this.#state = state;
    for (const listener of this.#listeners) listener();
  }
}
