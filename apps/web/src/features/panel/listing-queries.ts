import { type EntryDto, formatPathText, type ListingItem, type VfsPathDto } from "@fdash-app/contracts";
import { type CoreClient, partRows, type Row } from "@fdash-app/web-core";
import { type QueryClient, queryOptions } from "@tanstack/react-query";
import { CoreCallError, callValue } from "../core-call.ts";

/** Every folder listing, whatever folder and filter. */
export const listingsQueryKey = ["listing"] as const;
export const listingQueryKey = (text: string) => [...listingsQueryKey, text] as const;
/** A listing narrowed by the core (`filter`); under `listingQueryKey`, so live events refresh it. */
export const filteredListingQueryKey = (text: string, filter: string) =>
  [...listingQueryKey(text), "filter", filter] as const;
/** How many entries of a folder have arrived while its first listing is on the way. */
export const listingCountQueryKey = (text: string) => ["listing-count", text] as const;

/** A whole folder, hidden entries included. */
export interface FolderListing {
  /** Names what the listing holds: the core says when a folder is still the same (ADR-0057). */
  readonly tag: string;
  readonly rows: readonly Row[];
}

/** The listing of `folder` (`null`: of none), the same object as before when nothing in the folder changed. */
export function folderListingQuery(client: CoreClient, queryClient: QueryClient, folder: VfsPathDto | null) {
  const text = folder === null ? "" : formatPathText(folder);
  const queryKey = listingQueryKey(text);
  return queryOptions({
    queryKey,
    enabled: folder !== null,
    queryFn: async ({ signal }): Promise<FolderListing> => {
      const known = queryClient.getQueryData<FolderListing>(queryKey);
      if (known !== undefined) return fetchFolder(client, text, { known, signal });
      const countKey = listingCountQueryKey(text);
      const onCount = (count: number) => queryClient.setQueryData(countKey, count);
      onCount(0);
      return fetchFolder(client, text, { signal, onCount });
    },
    // Comparing every row with the one before takes longer than to draw them; the tag says whether they changed.
    structuralSharing: false,
  });
}

/** Reads a folder in parts; `known` is answered again when the folder is still the same. */
export async function fetchFolder(
  client: CoreClient,
  text: string,
  options: {
    readonly known?: FolderListing;
    readonly signal?: AbortSignal;
    /** Told the entries so far after every part. */
    readonly onCount?: (count: number) => void;
  } = {},
): Promise<FolderListing> {
  const { known, signal, onCount } = options;
  let folder: VfsPathDto | undefined;
  const seen: { last?: ListingItem } = {};
  let isBroken = false;
  const rows: Row[] = [];
  const onItem = (item: ListingItem) => {
    seen.last = item;
    if (item.type === "start") folder = item.path;
    if (item.type !== "part") return;
    const more = folder === undefined ? undefined : partRows(folder, item);
    if (more === undefined) isBroken = true;
    // One push per row: spreading them as arguments overflows the stack above about 120,000.
    for (const row of more ?? []) rows.push(row);
    onCount?.(rows.length);
  };
  const query = { path: text, hidden: "true", ...(known === undefined ? {} : { known: known.tag }) } as const;
  await callValue(client.readListing(query, onItem, signal === undefined ? {} : { signal }));
  const end = seen.last;
  if (end?.type === "error") throw new CoreCallError({ kind: "api", ...end.error });
  if (end?.type === "same" && end.tag === known?.tag) return known;
  if (end?.type === "end" && end.count === rows.length && !isBroken) return { tag: end.tag, rows };
  // A part of a folder must never pass for the whole.
  const wasCut = !isBroken && (end === undefined || end.type === "start" || end.type === "part");
  const message = "The listing of this folder is not complete";
  throw new CoreCallError({ kind: wasCut ? "network" : "protocol", message });
}

/**
 * The entries of a folder (`text` form) whose names match `filter`, hidden ones included; pages are joined (the core
 * filters before paging). A cursor that comes a second time (a plugin's mistake) fails it: the core sees one page at a
 * time and cannot tell a longer circle.
 */
export async function fetchMatching(
  client: CoreClient,
  text: string,
  filter: string,
): Promise<readonly EntryDto[]> {
  const entries: EntryDto[] = [];
  const seen = new Set<string>();
  let cursor: string | undefined;
  for (;;) {
    const page = await callValue(
      client.listDirectory({
        query: { path: text, hidden: "true", ...(cursor === undefined ? {} : { cursor }), filter },
      }),
    );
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
