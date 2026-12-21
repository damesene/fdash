import type { BookmarkDto, TabSetDto, VfsPathDto } from "@fdash/contracts";
import {
  type ClientResult,
  type CoreClient,
  type CoreClientError,
  movedBookmark,
  withBookmark,
  withoutBookmark,
} from "@fdash/web-core";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";
import { callValue } from "../core-call.ts";
import { useCoreClient } from "../core-client-context.tsx";

export const tabSetsQueryKey = ["tabSets"] as const;
export const bookmarksQueryKey = ["bookmarks"] as const;

export interface StoredBookmarks {
  readonly revision: number;
  readonly bookmarks: readonly BookmarkDto[];
}

/** The user's saved tab sets, by name; kept current by `tabSets.changed` events. */
export function useTabSets(): readonly TabSetDto[] {
  const client = useCoreClient();
  const query = useQuery({
    queryKey: tabSetsQueryKey,
    queryFn: async (): Promise<readonly TabSetDto[]> => (await callValue(client.listTabSets())).tabSets,
    select: (sets) => [...sets].sort((a, b) => a.name.localeCompare(b.name)),
  });
  return query.data ?? [];
}

/** The user's bookmarks; kept current by `bookmarks.changed` events. */
export function useBookmarks(): readonly BookmarkDto[] {
  const client = useCoreClient();
  const query = useQuery({
    queryKey: bookmarksQueryKey,
    queryFn: async (): Promise<StoredBookmarks> => callValue(client.getBookmarks()),
  });
  return query.data?.bookmarks ?? [];
}

/**
 * Changes the bookmark list based on the revision last read (ADR-0019). When another device changed
 * it meanwhile (`CONFLICT`), the list is read again and the same change is applied on top once.
 */
export async function changeBookmarks(
  client: CoreClient,
  known: StoredBookmarks | undefined,
  change: (bookmarks: readonly BookmarkDto[]) => readonly BookmarkDto[],
): Promise<ClientResult<StoredBookmarks>> {
  let current = known;
  if (current === undefined) {
    const read = await client.getBookmarks();
    if (!read.ok) return read;
    current = read.value;
  }
  const first = await client.saveBookmarks({ bookmarks: [...change(current.bookmarks)] }, current.revision);
  if (first.ok || first.error.kind !== "api" || first.error.code !== "CONFLICT") return first;
  const fresh = await client.getBookmarks();
  if (!fresh.ok) return fresh;
  return client.saveBookmarks({ bookmarks: [...change(fresh.value.bookmarks)] }, fresh.value.revision);
}

/**
 * Adds and removes bookmarks and saves tab sets; resolves to the error or `null`. A new tab set
 * gets its id from `newId` (`Platform.newId`).
 */
export function useUserDataActions(newId: () => string) {
  const client = useCoreClient();
  const queryClient = useQueryClient();
  const bookmarks = useCallback(
    async (change: (list: readonly BookmarkDto[]) => readonly BookmarkDto[]) => {
      const result = await changeBookmarks(
        client,
        queryClient.getQueryData<StoredBookmarks>(bookmarksQueryKey),
        change,
      );
      if (!result.ok) return result.error;
      queryClient.setQueryData(bookmarksQueryKey, result.value);
      return null;
    },
    [client, queryClient],
  );
  const addBookmark = useCallback(
    (path: VfsPathDto) => bookmarks((list) => withBookmark(list, path)),
    [bookmarks],
  );
  const removeBookmark = useCallback(
    (path: VfsPathDto) => bookmarks((list) => withoutBookmark(list, path)),
    [bookmarks],
  );
  const moveBookmark = useCallback(
    (path: VfsPathDto, by: -1 | 1) => bookmarks((list) => movedBookmark(list, path, by)),
    [bookmarks],
  );
  const saveTabSet = useCallback(
    async (
      name: string,
      panels: readonly [readonly VfsPathDto[], readonly VfsPathDto[]],
    ): Promise<CoreClientError | null> => {
      const result = await client.saveTabSet(newId(), {
        name,
        panels: [[...panels[0]], [...panels[1]]],
      });
      if (!result.ok) return result.error;
      void queryClient.invalidateQueries({ queryKey: tabSetsQueryKey });
      return null;
    },
    [client, queryClient, newId],
  );
  return { addBookmark, removeBookmark, moveBookmark, saveTabSet };
}
