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
import { listingPages } from "../listing-pages.ts";
import type { CancellationSignal } from "../ports/cancellation-signal.ts";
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
    // With a filter `limit` counts matches here, so the provider's pages have their own size.
    const pages = listingPages(provider.value, dir, {
      ...(options.cursor === undefined ? {} : { cursor: options.cursor }),
      ...(options.limit === undefined || filter !== undefined ? {} : { limit: options.limit }),
      ...(options.signal === undefined ? {} : { signal: options.signal }),
    });
    const entries: Entry[] = [];
    let last: DirectoryListing = { entries, complete: true };
    for await (const page of pages) {
      if (!page.ok) return page;
      last = page.value;
      // One push per entry: spreading a page as arguments overflows the stack above about 120,000.
      for (const entry of last.entries) if (keep(entry)) entries.push(entry);
      // Without a filter one page of the provider is one page of the answer.
      if (filter === undefined || (options.limit !== undefined && entries.length >= options.limit)) break;
    }
    return { ok: true, value: { ...last, entries } };
  }
}
