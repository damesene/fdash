import type { RootResolver } from "../mounts/root-resolver.ts";
import type { AccessPolicy } from "../ports/access-policy.ts";
import type { RootRegistry } from "../ports/root-registry.ts";
import { GetRoot } from "./get-root.ts";
import { ListDirectory } from "./list-directory.ts";
import { ListRoots } from "./list-roots.ts";
import { ReadContent } from "./read-content.ts";
import { StatEntry } from "./stat-entry.ts";

export interface UseCaseDeps {
  readonly roots: RootRegistry;
  /** Resolves any path, mounts included, to its provider. */
  readonly resolver: RootResolver;
  readonly access: AccessPolicy;
}

/**
 * Every use case of the core, built from the same dependencies. Transports reach use cases only
 * through this object, and the access test iterates over it, so a new use case cannot be added
 * without proving it asks the `AccessPolicy`.
 */
export function createUseCases(deps: UseCaseDeps) {
  return {
    listRoots: new ListRoots(deps),
    getRoot: new GetRoot(deps),
    listDirectory: new ListDirectory(deps),
    statEntry: new StatEntry(deps),
    readContent: new ReadContent(deps),
  } as const;
}

export type UseCases = ReturnType<typeof createUseCases>;
