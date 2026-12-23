import { BOOKMARKS_DATA, type BookmarkDto, formatPathText, type VfsPathDto } from "@fdash-app/contracts";
import {
  activeTab,
  bookmarkCommands,
  bookmarkMovedTo,
  type CoreClientError,
  findBookmark,
  findTab,
  folderOf,
  isBookmarkedLocation,
  type PanelIndex,
  withBookmark,
  withoutBookmark,
} from "@fdash-app/web-core";
import { createElement, type ReactNode } from "react";
import { errorText } from "../../features/errors/error-text.ts";
import type {
  FolderGroup,
  ModuleHost,
  ModuleInstance,
  PathRowEndProps,
  PlacesSectionProps,
} from "../web-module.ts";
import { BookmarkButton } from "./bookmark-button.tsx";
import { BookmarksSection } from "./bookmarks-section.tsx";
import type { BookmarksState, OpenHotlist } from "./bookmarks-state.ts";
import { HotlistMenu } from "./hotlist-menu.tsx";

/**
 * Bookmarks in the shell (ADR-0031): the list (a document of the per-user data store), the bookmark
 * button at the end of each path row with the hotlist it opens, the bookmarks section of the places
 * view and the bookmarks group of the folder picker. Behaviour is web-core's (`modules/bookmarks`);
 * this class keeps the state and talks to the shell.
 */
export class BookmarksRuntime implements ModuleInstance, BookmarksState {
  readonly host: ModuleHost;
  readonly #list;
  readonly #listeners = new Set<() => void>();
  readonly #buttons: [HTMLElement | null, HTMLElement | null] = [null, null];
  #hotlist: OpenHotlist | null = null;
  #stopList: (() => void) | null = null;
  readonly commands: ReturnType<typeof bookmarkCommands>;

  constructor(host: ModuleHost) {
    this.host = host;
    this.#list = host.userData.document(BOOKMARKS_DATA);
    this.commands = bookmarkCommands({
      bookmarks: () => this.bookmarks,
      add: (path) => this.#change((list) => withBookmark(list, path), host.t("bookmarks.added")),
      remove: (path) => this.#change((list) => withoutBookmark(list, path), host.t("bookmarks.removed")),
      openHotlist: () => this.openHotlist(host.store.getState().activePanel),
    });
  }

  get bookmarks(): readonly BookmarkDto[] {
    return this.#list.value;
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    this.#stopList ??= this.#list.subscribe(() => this.#changed());
    return () => {
      this.#listeners.delete(listener);
      if (this.#listeners.size === 0) {
        this.#stopList?.();
        this.#stopList = null;
      }
    };
  };

  readonly pathRowEnd = ({ panel, tabId }: PathRowEndProps): ReactNode =>
    createElement(BookmarkButton, { runtime: this, panel, tabId });

  readonly placesSection = (props: PlacesSectionProps): ReactNode =>
    createElement(BookmarksSection, { runtime: this, ...props });

  readonly folderGroups = (): readonly FolderGroup[] => [
    {
      id: "bookmarks",
      label: this.host.t("bookmarks.picker"),
      folders: this.bookmarks.map((bookmark) => ({ path: bookmark.path, name: this.nameOf(bookmark) })),
    },
  ];

  readonly overlay = (): ReactNode =>
    this.#hotlist === null ? null : createElement(HotlistMenu, { runtime: this, hotlist: this.#hotlist });

  /** A bookmark's name: its label, else its path. */
  nameOf(bookmark: BookmarkDto): string {
    return bookmark.label ?? formatPathText(bookmark.path);
  }

  /** Moves the bookmark `id` (`bookmarkId`) to `toIndex` (a drop in the places view) and saves the list. */
  moveTo(id: string, toIndex: number): void {
    const bookmark = findBookmark(this.bookmarks, id);
    if (bookmark !== undefined) this.#change((list) => bookmarkMovedTo(list, bookmark.path, toIndex), null);
  }

  /** Whether the folder a tab shows is bookmarked (the button is drawn filled). */
  isTabBookmarked(tabId: string): boolean {
    const tab = findTab(this.host.store.getState(), tabId);
    return isBookmarkedLocation(this.bookmarks, tab === undefined ? null : folderOf(tab));
  }

  /** Keeps a panel's bookmark button (the hotlist opened with Ctrl+D is anchored there). */
  buttonOf(panel: PanelIndex) {
    return (element: HTMLElement | null) => {
      this.#buttons[panel] = element;
    };
  }

  /** Opens the hotlist of a panel's active tab (the panel becomes the active one). */
  openHotlist(panel: PanelIndex, anchor?: HTMLElement): void {
    if (this.host.store.getState().activePanel !== panel) {
      this.host.store.dispatch({ type: "focusPanel", panel });
    }
    this.#hotlist = { panel, anchor: anchor ?? this.#buttons[panel] };
    this.#changed();
  }

  closeHotlist(): void {
    this.#hotlist = null;
    this.#changed();
  }

  /** The folder of the active tab of the active panel (the hotlist acts on it). */
  activeLocation(): VfsPathDto | null {
    return folderOf(activeTab(this.host.store.getState()));
  }

  #change(change: (list: readonly BookmarkDto[]) => readonly BookmarkDto[], done: string | null): void {
    void this.#list
      .change((list) => [...change(list)])
      .then((error: CoreClientError | null) => {
        if (error !== null) {
          this.host.notify(
            this.host.t("bookmarks.failed", { message: errorText(this.host.t, error) }),
            "error",
          );
        } else if (done !== null) this.host.notify(done);
      });
  }

  #changed(): void {
    for (const listener of this.#listeners) listener();
  }
}
