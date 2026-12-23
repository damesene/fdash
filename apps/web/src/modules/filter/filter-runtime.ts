import {
  activeTab,
  type BrowseContext,
  type Command,
  closeFilter,
  type FilterState,
  filterCommands,
  filterNarrowing,
  findTab,
  folderOf,
  type ListingNarrowing,
  NO_FILTERS,
  panelOf,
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

  /** A character typed in a file list goes to the active tab's filter, whose input takes the focus. */
  readonly type = (text: string): boolean => {
    const tab = activeTab(this.#host.store.getState());
    this.#update(typeInFilter(this.#snapshot.filters, tab, text), tab.id);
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

  /** The input's text changed. */
  readonly setQuery = (tabId: string, query: string): void => {
    const tab = findTab(this.#host.store.getState(), tabId);
    if (tab !== undefined) this.#update(setFilter(this.#snapshot.filters, tab, query), undefined);
  };

  /** Enter or Down in the input: on to the first row shown. */
  readonly leave = (tabId: string): void => {
    const panel = panelOf(this.#host.store.getState(), tabId);
    if (panel !== undefined) this.#host.focusList(panel, { firstRow: true });
  };

  /** Closes the filter through its command (the input's X and Escape). */
  readonly closeByCommand = (tabId: string): void => {
    this.#host.run("filter.close", { targetTabId: tabId });
  };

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
