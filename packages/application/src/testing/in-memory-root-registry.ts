import {
  type DomainError,
  domainError,
  err,
  ok,
  type Result,
  type Root,
  type RootId,
  type RootKey,
  type VfsPath,
} from "@fdash-app/domain";
import type { RootRegistry } from "../ports/root-registry.ts";
import type { VfsProvider } from "../ports/vfs-provider.ts";
import { InMemoryVfs } from "./in-memory-vfs.ts";

/**
 * Roots backed by the given providers, in the given order. Two `InMemoryVfs` roots with the same
 * `deviceId` are on the same device, so `renameAcrossRoots` works between them, unless one is a second
 * mount (`mountOf`), as on Linux.
 */
export class InMemoryRootRegistry implements RootRegistry {
  readonly #roots: readonly Root[];
  readonly #providers: ReadonlyMap<RootKey, VfsProvider>;

  constructor(providers: readonly VfsProvider[], labels: Readonly<Record<string, string>> = {}) {
    this.#providers = new Map(providers.map((provider) => [provider.root.rootKey, provider]));
    this.#roots = providers.map((provider) => ({
      path: provider.root,
      label: labels[provider.root.rootId] ?? provider.root.rootId,
      capabilities: provider.capabilities(),
    }));
  }

  list(): readonly Root[] {
    return this.#roots;
  }

  provider(id: RootId): Result<VfsProvider, DomainError> {
    const provider = this.#providers.get(id as string as RootKey);
    return provider === undefined
      ? err(domainError("NOT_FOUND", `Unknown root '${id}'`, { rootId: id }))
      : ok(provider);
  }

  async sameDevice(a: VfsPath, b: VfsPath): Promise<boolean> {
    const first = this.#providers.get(a.rootKey);
    const second = this.#providers.get(b.rootKey);
    if (first === undefined || second === undefined) {
      return false;
    }
    if (first === second) {
      return true;
    }
    return (
      first instanceof InMemoryVfs && second instanceof InMemoryVfs && first.deviceId === second.deviceId
    );
  }

  /** This fake has no hard links, so one identity is one entry. */
  async sameEntry(a: VfsPath, b: VfsPath): Promise<Result<boolean, DomainError>> {
    const identities: (string | undefined)[] = [];
    for (const path of [a, b]) {
      const provider = this.#providers.get(path.rootKey);
      if (provider === undefined) return err(domainError("NOT_FOUND", "Unknown root"));
      const entry = await provider.stat(path);
      if (!entry.ok) return entry;
      identities.push(entry.value.identity);
    }
    return ok(identities[0] !== undefined && identities[0] === identities[1]);
  }

  async renameAcrossRoots(
    from: VfsPath,
    to: VfsPath,
    options: { readonly overwrite: boolean },
  ): Promise<Result<void, DomainError>> {
    const source = this.#providers.get(from.rootKey);
    const target = this.#providers.get(to.rootKey);
    if (
      !(await this.sameDevice(from, to)) ||
      !(source instanceof InMemoryVfs) ||
      !(target instanceof InMemoryVfs) ||
      (source !== target && (source.isMount || target.isMount))
    ) {
      return err(
        domainError("UNSUPPORTED", "The roots are not on the same device", {
          from: from.toString(),
          to: to.toString(),
        }),
      );
    }
    if (source === target) {
      return source.rename(from, to, options);
    }
    return source.moveTo(from, target, to, options);
  }

  async dispose(): Promise<void> {
    await Promise.all([...this.#providers.values()].map((provider) => provider.dispose()));
  }
}
