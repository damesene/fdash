import {
  activeTab,
  type BrowseContext,
  type Command,
  closeFilter,
  cursorRow,
  type FilterState,
  filterCommands,
  filterEnter,
  filterNarrowing,
  findTab,
  folderData,
  folderOf,
  type ListingNarrowing,
  NO_FILTERS,
  type PanelIndex,
  panelOf,
  queryLeavesParentRow,
  reconcileFilters,
  sameLocation,
  setFilter,
  type TabState,
  typeInFilter,
} from "@fdash-app/web-core";
import { createElement, type ReactNode } from "react";

type BrowseCommandOf = Command<BrowseContext>;

import type { ModuleHost, ModuleInstance, PanelFooterProps } from "../web-module.ts";
import { FilterFooter } from "./filter-footer.tsx";
import type { FilterInputSource, FilterSnapshot } from "./filter-snapshot.ts";

/**
 * Type to filter in the shell (owner decision 2026-12-21): holds the tabs' filters (web-core
 * `FilterState`, session only), drops a filter when its tab shows another folder, narrows the
 * tabs' views and draws the input at the bottom of a panel. Behaviour is web-core's; this class
 * only keeps the state and talks to the shell.
 */
export class FilterRuntime implements ModuleInstance, FilterInputSource {
  readonly #host: ModuleHost;
  readonly #listeners = new Set<() => void>();
  readonly #narrowings = new Map<string, ListingNarrowing | null>();
  #snapshot: FilterSnapshot = { filters: NO_FILTERS, focus: null };
  #token = 0;
  #stopWatching: (() => void) | null = null;
  readonly commands: readonly BrowseCommandOf[];

  constructor(host: ModuleHost) {
    this.#host = host;
    this.commands = filterCommands({
      open: (tabId) => this.open(tabId),
      close: (tabId) => this.close(tabId),
      isOpen: (tabId) => this.#snapshot.filters[tabId] !== undefined,
    });
  }

  readonly getSnapshot = (): FilterSnapshot => this.#snapshot;

  readonly panelFooter = ({ tabId }: PanelFooterProps): ReactNode =>
    createElement(FilterFooter, { source: this, tabId });

  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    if (this.#stopWatching === null) {
      this.#stopWatching = this.#host.store.subscribe(() => this.#reconcile());
      this.#reconcile();
    }
    return () => {
      this.#listeners.delete(listener);
      if (this.#listeners.size === 0) {
        this.#stopWatching?.();
        this.#stopWatching = null;
      }
    };
  };

  /** The narrowing of a tab's view; one object per query, so views keep their rows meanwhile. */
  readonly narrowing = (tab: TabState): ListingNarrowing | null => {
    const filter = this.#snapshot.filters[tab.id];
    if (filter === undefined || !sameLocation(filter.location, folderOf(tab))) return null;
    if (!this.#narrowings.has(filter.query)) this.#narrowings.set(filter.query, filterNarrowing(filter));
    return this.#narrowings.get(filter.query) ?? null;
  };

  /** A character typed in a file list (in no other tab) goes to the active tab's filter, whose input takes the focus. */
  readonly type = (text: string): boolean => {
    const tab = activeTab(this.#host.store.getState());
    if (folderData(tab) === undefined) return false;
    this.#queryTo(tab, typeInFilter(this.#snapshot.filters, tab, text), tab.id);
    return true;
  };

  open(tabId: string): void {
    const tab = findTab(this.#host.store.getState(), tabId);
    if (tab !== undefined) this.#update(setFilter(this.#snapshot.filters, tab), tabId);
  }

  close(tabId: string): void {
    this.#update(closeFilter(this.#snapshot.filters, tabId), null);
    const panel = panelOf(this.#host.store.getState(), tabId);
    if (panel !== undefined) this.#host.focusList(panel);
  }

  readonly focusTaken = (): void => this.#update(this.#snapshot.filters, null);

  /** The input's text changed. */
  readonly setQuery = (tabId: string, query: string): void => {
    const tab = findTab(this.#host.store.getState(), tabId);
    if (tab !== undefined) this.#queryTo(tab, setFilter(this.#snapshot.filters, tab, query), undefined);
  };

  /** Enter in the input (web-core `filterEnter`): opens the row under the cursor, as in the list. */
  readonly enter = (tabId: string): void => {
    const state = this.#host.store.getState();
    const tab = findTab(state, tabId);
    const panel = panelOf(state, tabId);
    const folder = tab === undefined ? undefined : folderData(tab);
    if (folder === undefined || panel === undefined) return;
    const row = cursorRow(this.#host.rowsOf(panel), folder.cursor);
    const does = filterEnter(this.#host.input(), row, this.#snapshot.filters[tabId]?.query ?? "");
    if (does === "nothing") return;
    this.#toList(panel);
    if (does === "open") this.#host.run("entry.open");
  };

  /** Up or Down in the input: the cursor moves by a row and the list takes the focus. */
  readonly move = (tabId: string, direction: "up" | "down"): void => {
    const panel = panelOf(this.#host.store.getState(), tabId);
    if (panel === undefined) return;
    this.#toList(panel);
    this.#host.run(direction === "up" ? "cursor.up" : "cursor.down");
  };

  /** Closes the filter through its command (the input's X and Escape). */
  readonly closeByCommand = (tabId: string): void => {
    this.#host.run("filter.close", { targetTabId: tabId });
  };

  /** The panel becomes the active one, which commands act on, and its list takes the focus. */
  #toList(panel: PanelIndex): void {
    const { store, focusList } = this.#host;
    if (store.getState().activePanel !== panel) store.dispatch({ type: "focusPanel", panel });
    focusList(panel);
  }

  /** New filters after the query of `tab` changed; an unset cursor is on the first entry shown. */
  #queryTo(tab: TabState, filters: FilterState, focusTabId: string | undefined): void {
    this.#update(filters, focusTabId);
    const folder = folderData(tab);
    if (folder !== undefined && queryLeavesParentRow(folder, filters[tab.id]?.query ?? "")) {
      this.#host.store.dispatch({ type: "setCursor", name: null, tabId: tab.id });
    }
  }

  #reconcile(): void {
    this.#update(reconcileFilters(this.#snapshot.filters, this.#host.store.getState()), undefined);
  }

  /** New filters; `focusTabId` asks that tab's input for the focus (`null` drops the request). */
  #update(filters: FilterState, focusTabId: string | null | undefined): void {
    const focus =
      focusTabId === undefined
        ? this.#snapshot.focus
        : focusTabId === null
          ? null
          : { tabId: focusTabId, token: ++this.#token };
    if (filters === this.#snapshot.filters && focus === this.#snapshot.focus) return;
    this.#snapshot = { filters, focus };
    for (const listener of this.#listeners) listener();
  }
}
