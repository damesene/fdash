import type { AccessPolicy } from "../ports/access-policy.ts";
import type { RootRegistry } from "../ports/root-registry.ts";
import { ListRoots } from "./list-roots.ts";

export interface UseCaseDeps {
  readonly roots: RootRegistry;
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
  } as const;
}

export type UseCases = ReturnType<typeof createUseCases>;
