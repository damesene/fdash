import type { FrameRect } from "@fdash-app/ui-kit";
import {
  type FrameKey,
  type KeeperLimits,
  type KeeperState,
  keepFrames,
  type LiveFrame,
  NO_FRAMES,
  type PageFile,
} from "@fdash-app/web-core";

export interface DeskState {
  readonly keeper: KeeperState;
  /** Where each tab's page belongs; the last place stays while nothing shows the tab. */
  readonly rects: ReadonlyMap<string, FrameRect>;
  /** Frames whose page did not start (ids of `LiveFrame`). */
  readonly failed: ReadonlySet<number>;
  /** What lies or moves over the pages now, the strongest of all (`FrameCover`). */
  readonly cover: FrameCover | null;
  /** The tab whose page files dragged over it would be dropped on. */
  readonly dropOver: string | null;
}

/**
 * What a part of the app needs of the pages while it is over them, weakest first: `pointer`, a drag
 * that must not lose the pointer to a page; `all`, a drawer, so the focus stays out too; `hidden`, the
 * pages of the phone glide and a frame cannot follow them.
 */
export type FrameCover = "pointer" | "all" | "hidden";
const COVERS: readonly FrameCover[] = ["hidden", "all", "pointer"];

const sameRect = (a: FrameRect | undefined, b: FrameRect) =>
  a !== undefined && a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;

/**
 * Where the frame layer and the views that show a page meet (ADR-0038): a view draws a `FrameSlot`
 * for its tab and never the frame itself, the `FrameLayer` draws the frames web-core keeps
 * (`keepFrames`) at the slots' places. One per window.
 */
export class FrameDesk {
  #limits: KeeperLimits = { hidden: 0 };
  readonly #listeners = new Set<() => void>();
  readonly #focusLeave = new Map<string, () => void>();
  readonly #focusPage = new Map<string, () => void>();
  readonly #hasUser = new Map<string, () => boolean>();
  readonly #leaveField = new Map<string, () => void>();
  readonly #takeFiles = new Map<string, (files: readonly PageFile[]) => void>();
  readonly #covers = new Map<object, FrameCover>();
  /** The tab whose page gets the focus once it can take it, and what had the focus when it was asked for. */
  #focusWanted: { readonly tabId: string; readonly from: Element | null } | null = null;
  #state: DeskState = { keeper: NO_FRAMES, rects: new Map(), failed: new Set(), cover: null, dropOver: null };

  readonly getState = (): DeskState => this.#state;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  /** The tabs with a page: those on screen and all open ones, and how many stay loaded behind them. */
  keep(shown: readonly FrameKey[], open: readonly FrameKey[], limits: KeeperLimits): void {
    this.#limits = limits;
    const keeper = keepFrames(this.#state.keeper, { type: "tabs", shown, open }, this.#limits);
    const tabs = new Set([...shown, ...open].map((key) => key.tabId));
    const rects = new Map([...this.#state.rects].filter(([tabId]) => tabs.has(tabId)));
    this.#set({ ...this.#state, keeper, rects, failed: this.#stillLive(keeper) });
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

  /**
   * Gives the page of a tab the focus, now or once it has started and is in sight. `from` has the focus
   * now: a page that takes it later asks whether the user went on from there meanwhile.
   */
  focusPage(tabId: string, from: Element | null): void {
    this.#focusWanted = { tabId, from };
    this.#focusPage.get(tabId)?.();
  }

  /**
   * The page of a tab can take the focus now, by `focus`; it takes it if it was asked to meanwhile and
   * `mayTake` says that the focus is still where it was then, or free.
   */
  onFocusPage(tabId: string, focus: () => void, mayTake: (from: Element | null) => boolean): () => void {
    const take = () => {
      this.#focusWanted = null;
      focus();
    };
    this.#focusPage.set(tabId, take);
    const wanted = this.#focusWanted;
    if (wanted?.tabId === tabId) {
      this.#focusWanted = null;
      if (mayTake(wanted.from)) focus();
    }
    return () => {
      if (this.#focusPage.get(tabId) === take) this.#focusPage.delete(tabId);
    };
  }

  /** The page of a tab got the focus: the user is there now, so no other page takes it from them later. */
  pageFocused(tabId: string): void {
    if (this.#focusWanted?.tabId !== tabId) this.#focusWanted = null;
  }

  /** How to ask whether the focus is in the page of a tab, or nowhere, and nothing keeps it out, set by its frame. */
  onHasUser(tabId: string, ask: () => boolean): () => void {
    this.#hasUser.set(tabId, ask);
    return () => {
      if (this.#hasUser.get(tabId) === ask) this.#hasUser.delete(tabId);
    };
  }

  /**
   * Whether the user can be in the page of a tab now: it is in sight, the focus is in it or nowhere, and nothing
   * lies over the pages. Which of two such pages it is, `isAttended` says.
   */
  hasUser(tabId: string): boolean {
    return this.#state.cover === null && this.#hasUser.get(tabId)?.() === true;
  }

  /** How to take the focus out of a field of a tab's page, set by the view that draws the page itself. */
  onLeaveField(tabId: string, leave: () => void): () => void {
    this.#leaveField.set(tabId, leave);
    return () => {
      if (this.#leaveField.get(tabId) === leave) this.#leaveField.delete(tabId);
    };
  }

  /** What stands in a field of a tab's page counts as entered. A field elsewhere keeps the focus. */
  leaveField(tabId: string): void {
    this.#leaveField.get(tabId)?.();
  }

  /** Whether the page of a tab is what a drag would drop its files on, told by the view that shows it. */
  setDropOver(tabId: string, over: boolean): void {
    const dropOver = over ? tabId : this.#state.dropOver === tabId ? null : this.#state.dropOver;
    if (dropOver !== this.#state.dropOver) this.#set({ ...this.#state, dropOver });
  }

  /** What files dropped on the page of a tab do, set by its frame. */
  onFiles(tabId: string, take: (files: readonly PageFile[]) => void): () => void {
    this.#takeFiles.set(tabId, take);
    return () => {
      if (this.#takeFiles.get(tabId) === take) this.#takeFiles.delete(tabId);
    };
  }

  giveFiles(tabId: string, files: readonly PageFile[]): void {
    this.#takeFiles.get(tabId)?.(files);
  }

  /** `owner` lies over the pages in this way, or no longer (`null`). */
  cover(owner: object, cover: FrameCover | null): void {
    if (cover === null) this.#covers.delete(owner);
    else this.#covers.set(owner, cover);
    const all = [...this.#covers.values()];
    const strongest = COVERS.find((each) => all.includes(each)) ?? null;
    if (strongest !== this.#state.cover) this.#set({ ...this.#state, cover: strongest });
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
