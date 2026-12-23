import {
  type DirectoryListing,
  type DomainError,
  displayName,
  type Entry,
  nameFilter,
  type Result,
  type UserIdentity,
  type VfsPath,
} from "@fdash-app/domain";
import type { CancellationSignal } from "../ports/cancellation-signal.ts";
import type { VfsProvider } from "../ports/vfs-provider.ts";
import { type ReadDeps, readableProvider } from "./read-access.ts";

export interface ListDirectoryOptions {
  /** Include hidden items (dot files). */
  readonly showHidden: boolean;
  readonly cursor?: string;
  readonly limit?: number;
  /**
   * Only entries whose display name matches this query (`matchesNameFilter`, the client's "type to
   * filter"), applied before paging: a page holds at least `limit` matches unless it is the last.
   */
  readonly filter?: string;
  readonly signal?: CancellationSignal;
}

/** One page of a directory listing (brief 9), without hidden items unless asked for. */
export class ListDirectory {
  readonly #deps: ReadDeps;

  constructor(deps: ReadDeps) {
    this.#deps = deps;
  }

  async execute(
    identity: UserIdentity,
    dir: VfsPath,
    options: ListDirectoryOptions,
  ): Promise<Result<DirectoryListing, DomainError>> {
    const provider = await readableProvider(this.#deps, identity, dir);
    if (!provider.ok) return provider;
    const { filter } = options;
    const matches = filter === undefined ? undefined : nameFilter(filter);
    const keep = (entry: Entry) =>
      (options.showHidden || !entry.isHidden) && (matches === undefined || matches(displayName(entry.name)));
    if (filter === undefined) {
      const listing = await listPage(provider.value, dir, options, options.cursor);
      if (!listing.ok || options.showHidden) return listing;
      return { ok: true, value: { ...listing.value, entries: listing.value.entries.filter(keep) } };
    }
    return filteredPage(provider.value, dir, options, keep);
  }
}

function listPage(
  provider: VfsProvider,
  dir: VfsPath,
  options: Pick<ListDirectoryOptions, "limit" | "signal">,
  cursor: string | undefined,
): Promise<Result<DirectoryListing, DomainError>> {
  return provider.list(dir, {
    ...(cursor === undefined ? {} : { cursor }),
    ...(options.limit === undefined ? {} : { limit: options.limit }),
    ...(options.signal === undefined ? {} : { signal: options.signal }),
  });
}

/**
 * Reads the provider's pages (of the provider's own size: `limit` counts matches here) until
 * `limit` entries matched or the listing ended.
 */
async function filteredPage(
  provider: VfsProvider,
  dir: VfsPath,
  options: ListDirectoryOptions,
  keep: (entry: Entry) => boolean,
): Promise<Result<DirectoryListing, DomainError>> {
  const entries: Entry[] = [];
  let cursor = options.cursor;
  for (;;) {
    const page = await listPage(
      provider,
      dir,
      options.signal === undefined ? {} : { signal: options.signal },
      cursor,
    );
    if (!page.ok) return page;
    // One push per entry: spreading a page as arguments overflows the stack above about 120,000.
    for (const entry of page.value.entries) if (keep(entry)) entries.push(entry);
    const enough = options.limit !== undefined && entries.length >= options.limit;
    if (page.value.complete || page.value.cursor === undefined || enough) {
      return { ok: true, value: { ...page.value, entries } };
    }
    cursor = page.value.cursor;
  }
}
