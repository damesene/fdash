import { type EntryDto, formatPathText, type RootDto } from "@fdash-app/contracts";
import {
  activeTab,
  allTabs,
  type CoreClient,
  entryRows,
  type FolderData,
  findTab,
  folderData,
  itemCount,
  type ListingNarrowing,
  narrowView,
  openerOf,
  otherPanel,
  type Row,
  rootRows,
  successorIn,
  type TabState,
  viewEntries,
  type WorkspaceState,
  withParentRow,
} from "@fdash-app/web-core";
import { useQuery } from "@tanstack/react-query";
import { type RefObject, useCallback, useEffect, useMemo, useRef } from "react";
import { CoreCallError, callValue } from "../core-call.ts";
import { useCoreClient } from "../core-client-context.tsx";

export interface PanelView {
  readonly status: "loading" | "error" | "ready";
  readonly error: CoreCallError | undefined;
  /**
   * Rows in view order: a folder's parent row first, then its entries (hidden filtered, sorted);
   * empty while loading.
   */
  readonly rows: readonly Row[];
  /** Entries in the folder, hidden ones included. */
  readonly total: number;
  /** A request for the listing is running (also a refresh of a shown one). */
  readonly fetching: boolean;
  /**
   * The view is narrowed (type to filter): `of` counts the items without the narrowing ("12 of
   * 340 items"), `null` while the whole listing has not arrived. `null` when nothing narrows it.
   */
  readonly narrowed: { readonly of: number | null } | null;
}

/** How a tab's view is narrowed (a module such as the filter decides), `null` for no narrowing. */
export type NarrowingOf = (tab: TabState) => ListingNarrowing | null;

const NO_ROWS: readonly Row[] = [];
/** The view of a tab that lists nothing: no row a command could act on. */
const NOTHING_LISTED: PanelView = {
  status: "ready",
  error: undefined,
  rows: NO_ROWS,
  total: 0,
  fetching: false,
  narrowed: null,
};

const NO_NARROWING: NarrowingOf = () => null;

export const rootsQueryKey = ["roots"] as const;
/** Every folder listing, whatever folder and filter. */
export const listingsQueryKey = ["listing"] as const;
export const listingQueryKey = (text: string) => [...listingsQueryKey, text] as const;
/** A listing narrowed by the core (`filter`); under `listingQueryKey`, so live events refresh it. */
const filteredListingQueryKey = (text: string, filter: string) =>
  [...listingQueryKey(text), "filter", filter] as const;

export function useRoots() {
  const client = useCoreClient();
  return useQuery({
    queryKey: rootsQueryKey,
    queryFn: async (): Promise<readonly RootDto[]> => (await callValue(client.listRoots())).roots,
  });
}

/**
 * A whole folder listing (`text` form), hidden entries included; pages are joined. With `filter`
 * only the entries whose names match it (the core filters before paging). A cursor that comes a second
 * time (a plugin's mistake) fails it: the core sees one page at a time and cannot tell a longer circle.
 */
export async function fetchListing(
  client: CoreClient,
  text: string,
  filter?: string,
): Promise<readonly EntryDto[]> {
  const entries: EntryDto[] = [];
  const seen = new Set<string>();
  let cursor: string | undefined;
  for (;;) {
    const page = await callValue(
      client.listDirectory({
        query: {
          path: text,
          hidden: "true",
          ...(cursor === undefined ? {} : { cursor }),
          ...(filter === undefined ? {} : { filter }),
        },
      }),
    );
    // One push per entry: spreading a page as arguments overflows the stack above about 120,000.
    for (const entry of page.entries) entries.push(entry);
    if (page.complete || page.cursor === undefined) return entries;
    cursor = page.cursor;
    if (seen.has(cursor)) {
      const message = "The listing of this folder repeats itself";
      throw new CoreCallError({ kind: "api", code: "PLUGIN_ERROR", message });
    }
    seen.add(cursor);
  }
}

/**
 * What a tab lists: the roots overview, or a folder's entries; a tab without a folder of its own
 * (`undefined`) lists nothing and fetches no listing. Hidden entries are always fetched and
 * filtered here, so toggling them needs no request; pages of a large listing are joined.
 *
 * A narrowed tab (type to filter) filters the listing here while the client holds all of it; until
 * then the core filters (`GET /fs/list?filter=`), so a folder still loading shows its matches. Live
 * events refresh both under the `listing` key.
 *
 * `beside`: drawn next to the shown tab, for the phone's paging. It asks for nothing when the panel keeps
 * the same listing already (that of a viewer's opener), else each viewer opened there would list it again.
 */
export function usePanelView(
  shown: FolderData | undefined,
  collator: Intl.Collator,
  narrowing: ListingNarrowing | null = null,
  { beside = false }: { readonly beside?: boolean } = {},
): PanelView {
  const client = useCoreClient();
  const roots = useRoots();
  const folder = shown?.location ?? null;
  const text = folder === null ? null : formatPathText(folder);
  const listing = useQuery({
    queryKey: listingQueryKey(text ?? ""),
    enabled: text !== null,
    queryFn: () => (text === null ? Promise.resolve([]) : fetchListing(client, text)),
    // Its own observer counts too by then.
    refetchOnMount: (query) => !beside || query.getObserversCount() <= 1,
  });
  const serverFilter = narrowing?.serverFilter ?? "";
  const filtered = useQuery({
    queryKey: filteredListingQueryKey(text ?? "", serverFilter),
    enabled: text !== null && narrowing !== null && listing.data === undefined,
    queryFn: () => (text === null ? Promise.resolve([]) : fetchListing(client, text, serverFilter)),
  });
  // The core's filtered listing stands in only while the whole one has not arrived.
  const byCore = narrowing !== null && listing.data === undefined && filtered.data !== undefined;
  const source = folder === null ? roots : byCore ? filtered : listing;
  const all = useMemo(
    () =>
      folder === null ? rootRows(roots.data ?? []) : entryRows((byCore ? filtered.data : listing.data) ?? []),
    [folder, roots.data, listing.data, filtered.data, byCore],
  );
  const sort = shown?.sort;
  const showHidden = shown?.showHidden ?? false;
  const loaded = source.data !== undefined;
  const whole = useMemo(() => {
    if (sort === undefined) return NO_ROWS;
    const entries = viewEntries(all, { sort, showHidden, collator });
    return loaded ? withParentRow(entries, folder) : entries;
  }, [all, sort, showHidden, collator, loaded, folder]);
  const rows = useMemo(
    () => (narrowing === null || byCore ? whole : narrowView(whole, narrowing)),
    [whole, narrowing, byCore],
  );
  if (shown === undefined) return NOTHING_LISTED;
  const error = source.error instanceof CoreCallError ? source.error : undefined;
  return {
    status: source.isPending ? "loading" : source.isError ? "error" : "ready",
    error: source.isError
      ? (error ?? new CoreCallError({ kind: "network", message: String(source.error) }))
      : undefined,
    rows,
    total: all.length,
    fetching: source.isFetching,
    narrowed: narrowing === null ? null : { of: byCore ? null : itemCount(whole) },
  };
}

/**
 * The tab whose folder a panel keeps loaded: its active one, or, while that lists nothing (a viewer),
 * the one it was opened from, or the one it covers when the other panel shows that already. So live
 * events reach that list, and going back to it loads nothing.
 */
function listedTab(workspace: WorkspaceState, panel: 0 | 1): TabState {
  const tab = activeTab(workspace, panel);
  if (folderData(tab) !== undefined) return tab;
  const openerId = openerOf(tab);
  const opener = openerId === null ? undefined : findTab(workspace, openerId);
  if (opener !== undefined && opener !== activeTab(workspace, otherPanel(panel))) return opener;
  return successorIn(workspace.panels[panel], tab) ?? tab;
}

/**
 * The views of both panels' active tabs, and a ref that always holds their rows (read by commands
 * and events after a render).
 */
export function usePanelViews(
  workspace: WorkspaceState,
  collator: Intl.Collator,
  narrowingOf: NarrowingOf = NO_NARROWING,
): {
  readonly views: readonly [PanelView, PanelView];
  readonly rowsRef: RefObject<readonly [readonly Row[], readonly Row[]]>;
  /** The rows a tab lists, or listed when it was last shown; `undefined` when it was not shown yet. */
  readonly rowsOfTab: (tabId: string) => readonly Row[] | undefined;
} {
  const tabs = [listedTab(workspace, 0), listedTab(workspace, 1)] as const;
  const listed = [
    usePanelView(folderData(tabs[0]), collator, narrowingOf(tabs[0])),
    usePanelView(folderData(tabs[1]), collator, narrowingOf(tabs[1])),
  ] as const;
  const views = [
    tabs[0] === activeTab(workspace, 0) ? listed[0] : NOTHING_LISTED,
    tabs[1] === activeTab(workspace, 1) ? listed[1] : NOTHING_LISTED,
  ] as const;
  const rowsRef = useRef<readonly [readonly Row[], readonly Row[]]>([views[0].rows, views[1].rows]);
  rowsRef.current = [views[0].rows, views[1].rows];
  const lastRows = useRef<ReadonlyMap<string, readonly Row[]>>(new Map());
  const first = listed[0].rows;
  const second = listed[1].rows;
  // After the render, so a tab that is not shown keeps what it had.
  useEffect(() => {
    const open = new Set(allTabs(workspace).map((tab) => tab.id));
    const next = new Map([...lastRows.current].filter(([tabId]) => open.has(tabId)));
    for (const [panel, rows] of [first, second].entries())
      next.set(listedTab(workspace, panel === 0 ? 0 : 1).id, rows);
    lastRows.current = next;
  }, [workspace, first, second]);
  const rowsOfTab = useCallback((tabId: string) => lastRows.current.get(tabId), []);
  return { views, rowsRef, rowsOfTab };
}
