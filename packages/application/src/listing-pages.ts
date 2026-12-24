import {
  type DirectoryListing,
  type DomainError,
  domainError,
  type Entry,
  err,
  ok,
  type Result,
  type VfsPath,
} from "@fdash-app/domain";
import type { ListOptions, VfsProvider } from "./ports/vfs-provider.ts";

/**
 * The pages of a folder's listing from `options.cursor` on, as the provider makes them; ends after
 * the last page or the first failure. Every caller that needs more than one page reads them here: a
 * provider that hands out a cursor a second time (a plugin's mistake) would be read forever, so
 * that fails with `PLUGIN_ERROR` instead of the page that carries it.
 */
export async function* listingPages(
  provider: Pick<VfsProvider, "list">,
  dir: VfsPath,
  options: ListOptions = {},
): AsyncGenerator<Result<DirectoryListing, DomainError>, void, undefined> {
  const { cursor: first, ...rest } = options;
  const seen = new Set<string>();
  let cursor = first;
  for (;;) {
    if (cursor !== undefined) seen.add(cursor);
    const page = await provider.list(dir, { ...rest, ...(cursor === undefined ? {} : { cursor }) });
    if (!page.ok) {
      yield page;
      return;
    }
    const next = page.value.complete ? undefined : page.value.cursor;
    if (next !== undefined && seen.has(next)) {
      yield err(
        domainError("PLUGIN_ERROR", "The listing of this folder repeats itself", { path: dir.toString() }),
      );
      return;
    }
    yield page;
    if (next === undefined) return;
    cursor = next;
  }
}

/** Every entry of a folder, over all pages of its listing. */
export async function listAllEntries(
  provider: Pick<VfsProvider, "list">,
  dir: VfsPath,
  options: Omit<ListOptions, "cursor" | "limit"> = {},
): Promise<Result<readonly Entry[], DomainError>> {
  const entries: Entry[] = [];
  for await (const page of listingPages(provider, dir, options)) {
    if (!page.ok) return page;
    // One push per entry: spreading a page as arguments overflows the stack above about 120,000.
    for (const entry of page.value.entries) entries.push(entry);
  }
  return ok(entries);
}
