import type { Root, UserIdentity } from "@fdash/domain";
import type { RootRegistry } from "../ports/root-registry.ts";

/**
 * Lists the configured roots. Roots are global (no owner); the identity is still part of the
 * signature so that per-user permissions can be added without changing callers.
 */
export class ListRoots {
  readonly #roots: RootRegistry;

  constructor(deps: { readonly roots: RootRegistry }) {
    this.#roots = deps.roots;
  }

  execute(_identity: UserIdentity): readonly Root[] {
    return this.#roots.list();
  }
}
