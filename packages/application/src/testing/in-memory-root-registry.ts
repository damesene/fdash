import { type DomainError, domainError, err, ok, type Result, type Root, type RootId } from "@fdash/domain";
import type { RootRegistry } from "../ports/root-registry.ts";
import type { VfsProvider } from "../ports/vfs-provider.ts";

/** Roots backed by the given providers, in the given order. */
export class InMemoryRootRegistry implements RootRegistry {
  readonly #roots: readonly Root[];
  readonly #providers: ReadonlyMap<RootId, VfsProvider>;

  constructor(providers: readonly VfsProvider[], labels: Readonly<Record<string, string>> = {}) {
    this.#providers = new Map(providers.map((provider) => [provider.rootId, provider]));
    this.#roots = providers.map((provider) => ({
      id: provider.rootId,
      label: labels[provider.rootId] ?? provider.rootId,
      capabilities: provider.capabilities(),
    }));
  }

  list(): readonly Root[] {
    return this.#roots;
  }

  provider(id: RootId): Result<VfsProvider, DomainError> {
    const provider = this.#providers.get(id);
    return provider === undefined
      ? err(domainError("NOT_FOUND", `Unknown root '${id}'`, { rootId: id }))
      : ok(provider);
  }
}
