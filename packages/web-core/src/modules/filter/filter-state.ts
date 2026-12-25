/**
 * Type to filter (owner decision 2026-12-21, brief 11.6): the filters of the tabs. Each tab has its
 * own; a filter is open (its input shows) from the first typed character or the Filter command until
 * it is closed, and it ends when its tab shows another folder or closes. It lives for the session
 * only: nothing of it is stored, so a reload starts without filters.
 */
import { rowText } from "../../listing/listing-view.ts";
import type { ListingNarrowing } from "../../listing/narrowing.ts";
import {
  allTabs,
  folderOf,
  sameLocation,
  type TabLocation,
  type TabState,
  type WorkspaceState,
} from "../../workspace/workspace-state.ts";
import { nameFilter } from "./name-match.ts";

export interface TabFilter {
  /** What the user typed; empty while the input is open without a query. */
  readonly query: string;
  /** The folder it was typed in: the filter ends when the tab shows another one. */
  readonly location: TabLocation;
}

/** Open filters by tab id. */
export type FilterState = Readonly<Record<string, TabFilter>>;

export const NO_FILTERS: FilterState = {};

/** Opens the filter of `tab` (keeping its query) or sets its query. */
export function setFilter(state: FilterState, tab: TabState, query?: string): FilterState {
  const current = state[tab.id];
  const next = query ?? current?.query ?? "";
  if (current !== undefined && current.query === next) return state;
  return { ...state, [tab.id]: { query: next, location: folderOf(tab) } };
}

/** Adds typed text to the filter of `tab`, opening it. */
export function typeInFilter(state: FilterState, tab: TabState, text: string): FilterState {
  return setFilter(state, tab, (state[tab.id]?.query ?? "") + text);
}

/** Closes the filter of a tab: its view shows everything again. */
export function closeFilter(state: FilterState, tabId: string): FilterState {
  if (state[tabId] === undefined) return state;
  const { [tabId]: _closed, ...rest } = state;
  return rest;
}

/**
 * Drops the filters of tabs that closed or show another folder than the one they were typed in;
 * the same object when nothing changed.
 */
export function reconcileFilters(state: FilterState, workspace: WorkspaceState): FilterState {
  const tabs = new Map(allTabs(workspace).map((tab) => [tab.id, tab]));
  const stale = Object.entries(state).filter(([tabId, filter]) => {
    const tab = tabs.get(tabId);
    return tab === undefined || !sameLocation(folderOf(tab), filter.location);
  });
  return stale.reduce((next, [tabId]) => closeFilter(next, tabId), state);
}

/** How a filter narrows its tab's view; `null` while its query is blank (everything shows). */
export function filterNarrowing(filter: TabFilter | undefined): ListingNarrowing | null {
  if (filter === undefined || filter.query.trim() === "") return null;
  const { query } = filter;
  // Prepared once per query: a keystroke tests every row of the listing.
  const matches = nameFilter(query) ?? (() => true);
  return { keeps: (row) => matches(rowText(row)), serverFilter: query };
}
