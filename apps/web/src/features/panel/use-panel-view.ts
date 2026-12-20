import { type EntryDto, formatPathText, type RootDto } from "@fdash/contracts";
import {
  activeTab,
  type CoreClient,
  entryRows,
  type Row,
  rootRows,
  type TabState,
  viewEntries,
  type WorkspaceState,
  withParentRow,
} from "@fdash/web-core";
import { useQuery } from "@tanstack/react-query";
import { type RefObject, useMemo, useRef } from "react";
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
}

export const rootsQueryKey = ["roots"] as const;
export const listingQueryKey = (text: string) => ["listing", text] as const;

export function useRoots() {
  const client = useCoreClient();
  return useQuery({
    queryKey: rootsQueryKey,
    queryFn: async (): Promise<readonly RootDto[]> => (await callValue(client.listRoots())).roots,
  });
}

/** A whole folder listing (`text` form), hidden entries included; pages are joined. */
export async function fetchListing(client: CoreClient, text: string): Promise<readonly EntryDto[]> {
  const entries: EntryDto[] = [];
  let cursor: string | undefined;
  for (;;) {
    const page = await callValue(
      client.listDirectory(text, { showHidden: true, ...(cursor === undefined ? {} : { cursor }) }),
    );
    entries.push(...page.entries);
    if (page.complete || page.cursor === undefined) return entries;
    cursor = page.cursor;
  }
}

/**
 * What a tab shows: the roots overview, or a folder's listing. Hidden entries are always fetched and
 * filtered here, so toggling them needs no request; pages of a large listing are joined.
 */
export function usePanelView(tab: TabState, collator: Intl.Collator): PanelView {
  const client = useCoreClient();
  const roots = useRoots();
  const text = tab.location === null ? null : formatPathText(tab.location);
  const listing = useQuery({
    queryKey: listingQueryKey(text ?? ""),
    enabled: text !== null,
    queryFn: () => (text === null ? Promise.resolve([]) : fetchListing(client, text)),
  });
  const source = tab.location === null ? roots : listing;
  const all = useMemo(
    () => (tab.location === null ? rootRows(roots.data ?? []) : entryRows(listing.data ?? [])),
    [tab.location, roots.data, listing.data],
  );
  const loaded = tab.location === null ? roots.data !== undefined : listing.data !== undefined;
  const rows = useMemo(() => {
    const entries = viewEntries(all, { sort: tab.sort, showHidden: tab.showHidden, collator });
    return loaded ? withParentRow(entries, tab.location) : entries;
  }, [all, tab.sort, tab.showHidden, collator, loaded, tab.location]);
  const error = source.error instanceof CoreCallError ? source.error : undefined;
  return {
    status: source.isPending ? "loading" : source.isError ? "error" : "ready",
    error: source.isError
      ? (error ?? new CoreCallError({ kind: "network", message: String(source.error) }))
      : undefined,
    rows,
    total: all.length,
    fetching: source.isFetching,
  };
}

/**
 * The views of both panels' active tabs, and a ref that always holds their rows (read by commands
 * and events after a render).
 */
export function usePanelViews(
  workspace: WorkspaceState,
  collator: Intl.Collator,
): {
  readonly views: readonly [PanelView, PanelView];
  readonly rowsRef: RefObject<readonly [readonly Row[], readonly Row[]]>;
} {
  const views = [
    usePanelView(activeTab(workspace, 0), collator),
    usePanelView(activeTab(workspace, 1), collator),
  ] as const;
  const rowsRef = useRef<readonly [readonly Row[], readonly Row[]]>([views[0].rows, views[1].rows]);
  rowsRef.current = [views[0].rows, views[1].rows];
  return { views, rowsRef };
}
