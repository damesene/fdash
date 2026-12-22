import type { BookmarkDto, VfsPathDto } from "@fdash-app/contracts";
import type { PanelIndex } from "@fdash-app/web-core";
import type { ModuleHost } from "../web-module.ts";

/** The hotlist while open: the panel whose active tab it acts on and where it is anchored. */
export interface OpenHotlist {
  readonly panel: PanelIndex;
  readonly anchor: HTMLElement | null;
}

/** What the module's components read and call (`BookmarksRuntime` implements it). */
export interface BookmarksState {
  readonly host: ModuleHost;
  readonly bookmarks: readonly BookmarkDto[];
  /** A bookmark's name: its label, else its path. */
  nameOf(bookmark: BookmarkDto): string;
  /** Moves the bookmark `id` to `toIndex` (a drop in the places view) and saves the list. */
  moveTo(id: string, toIndex: number): void;
  /** Whether the folder a tab shows is bookmarked (the button is drawn filled). */
  isTabBookmarked(tabId: string): boolean;
  /** Keeps a panel's bookmark button (the hotlist opened with Ctrl+D is anchored there). */
  buttonOf(panel: PanelIndex): (element: HTMLElement | null) => void;
  /** Opens the hotlist of a panel's active tab (the panel becomes the active one). */
  openHotlist(panel: PanelIndex, anchor?: HTMLElement): void;
  closeHotlist(): void;
  /** The folder of the active tab of the active panel (the hotlist acts on it). */
  activeLocation(): VfsPathDto | null;
}
