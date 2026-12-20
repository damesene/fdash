import type { DirectoryListing, DomainError, Result, UserIdentity, VfsPath } from "@fdash/domain";
import type { CancellationSignal } from "../ports/cancellation-signal.ts";
import { type ReadDeps, readableProvider } from "./read-access.ts";

export interface ListDirectoryOptions {
  /** Include hidden items (dot files). */
  readonly showHidden: boolean;
  readonly cursor?: string;
  readonly limit?: number;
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
    const listing = await provider.value.list(dir, {
      ...(options.cursor === undefined ? {} : { cursor: options.cursor }),
      ...(options.limit === undefined ? {} : { limit: options.limit }),
      ...(options.signal === undefined ? {} : { signal: options.signal }),
    });
    if (!listing.ok || options.showHidden) return listing;
    return {
      ok: true,
      value: { ...listing.value, entries: listing.value.entries.filter((entry) => !entry.isHidden) },
    };
  }
}
