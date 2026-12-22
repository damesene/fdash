import type { DomainError, Entry, Result, UserIdentity, VfsPath } from "@fdash-app/domain";
import { type ReadDeps, readableProvider } from "./read-access.ts";

/** Metadata of one item (a final symlink is not followed). */
export class StatEntry {
  readonly #deps: ReadDeps;

  constructor(deps: ReadDeps) {
    this.#deps = deps;
  }

  async execute(identity: UserIdentity, path: VfsPath): Promise<Result<Entry, DomainError>> {
    const provider = await readableProvider(this.#deps, identity, path);
    if (!provider.ok) return provider;
    return provider.value.stat(path);
  }
}
