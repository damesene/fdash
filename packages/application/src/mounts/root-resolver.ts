import {
  type DomainError,
  domainError,
  err,
  isMountRootId,
  type MountSpec,
  mountRootId,
  mountSpecOf,
  ok,
  type Result,
  type Root,
  type RootId,
} from "@fdash/domain";
import type { Clock } from "../ports/clock.ts";
import type { PluginVfsProviderFactory } from "../ports/plugin-vfs-provider-factory.ts";
import type { RootRegistry } from "../ports/root-registry.ts";
import type { VfsProvider } from "../ports/vfs-provider.ts";
import {
  acquireMount,
  EMPTY_MOUNT_TABLE,
  ensureMount,
  expiredMounts,
  type MountHolder,
  type MountTable,
  releaseHolder,
  removeMount,
  setClientMounts,
} from "./mount-table.ts";

export interface RootResolverOptions {
  readonly registry: RootRegistry;
  /** Absent until plugins exist (M5): mounted roots then fail with `UNSUPPORTED`. */
  readonly factory?: PluginVfsProviderFactory;
  readonly clock: Clock;
  /** How long an unused mount stays open. */
  readonly idleGraceMs: number;
}

/**
 * The single way use cases and the job coordinator reach a root: configured roots from the
 * `RootRegistry`, mounted roots (archives opened as folders) opened on demand through the
 * `PluginVfsProviderFactory` and kept alive by the {@link MountTable} model. Because a mounted root
 * id names its source and provider, any path, including one restored from a tab after a restart,
 * resolves without prior registration (ADR-0004).
 */
export class RootResolver {
  readonly #options: RootResolverOptions;
  #table: MountTable = EMPTY_MOUNT_TABLE;
  readonly #open = new Map<RootId, Promise<Result<VfsProvider, DomainError>>>();

  constructor(options: RootResolverOptions) {
    this.#options = options;
  }

  /** Configured roots, in configuration order. Mounts are not listed. */
  configuredRoots(): readonly Root[] {
    return this.#options.registry.list();
  }

  /** The provider of any root, opening a mount (and the mounts it is nested in) when needed. */
  async provider(rootId: RootId): Promise<Result<VfsProvider, DomainError>> {
    if (!isMountRootId(rootId)) {
      return this.#options.registry.provider(rootId);
    }
    const pending = this.#open.get(rootId);
    if (pending !== undefined) {
      return pending;
    }
    const opening = this.#openMount(rootId);
    this.#open.set(rootId, opening);
    const result = await opening;
    if (!result.ok) {
      this.#open.delete(rootId);
    }
    return result;
  }

  /** Any root as the UI shows it; a mount is labelled with its source file's name. */
  async root(rootId: RootId): Promise<Result<Root, DomainError>> {
    const spec = mountSpecOf(rootId);
    if (spec === undefined) {
      const root = this.configuredRoots().find((candidate) => candidate.id === rootId);
      return root === undefined ? err(domainError("NOT_FOUND", "Unknown root", { rootId })) : ok(root);
    }
    const provider = await this.provider(rootId);
    if (!provider.ok) {
      return provider;
    }
    return ok({
      id: rootId,
      label: spec.source.name ?? rootId,
      capabilities: provider.value.capabilities(),
      mount: spec,
    });
  }

  /** Opens a file as a folder for `holder` and returns the mounted root. */
  async mount(spec: MountSpec, holder: MountHolder): Promise<Result<Root, DomainError>> {
    const rootId = mountRootId(spec);
    if (!rootId.ok) {
      return rootId;
    }
    const root = await this.root(rootId.value);
    if (root.ok) {
      this.#table = acquireMount(this.#table, rootId.value, holder);
    }
    return root;
  }

  /** A job reading from mounted roots holds them until {@link release}. */
  acquire(rootId: RootId, holder: MountHolder): void {
    this.#table = acquireMount(this.#table, rootId, holder);
  }

  release(holder: MountHolder): void {
    this.#table = releaseHolder(this.#table, holder, this.#options.clock.now());
  }

  /** The mounted roots a client's tabs show; an empty set when the client disconnects. */
  setClientMounts(clientId: string, rootIds: readonly RootId[]): void {
    this.#table = setClientMounts(
      this.#table,
      clientId,
      rootIds.filter(isMountRootId),
      this.#options.clock.now(),
    );
  }

  /** Disposes mounts unused for longer than the grace period. Returns the closed root ids. */
  async sweep(): Promise<readonly RootId[]> {
    const closed: RootId[] = [];
    for (;;) {
      const expired = expiredMounts(this.#table, this.#options.clock.now(), this.#options.idleGraceMs);
      const next = expired[0];
      if (next === undefined) {
        return closed;
      }
      closed.push(...(await this.close(next)));
    }
  }

  /**
   * Closes a mount and every mount nested in it, whether held or not (its plugin was disabled, its
   * source changed). The caller publishes `mounts.closed` so tabs leave them.
   */
  async close(rootId: RootId): Promise<readonly RootId[]> {
    const { table, removed } = removeMount(this.#table, rootId, this.#options.clock.now());
    this.#table = table;
    const ids = removed.length === 0 ? [rootId] : removed;
    for (const id of ids) {
      const opened = this.#open.get(id);
      this.#open.delete(id);
      const provider = opened === undefined ? undefined : await opened;
      if (provider?.ok === true) {
        await provider.value.dispose();
      }
    }
    return ids;
  }

  /** Mounts currently tracked (for diagnostics and tests). */
  get mountTable(): MountTable {
    return this.#table;
  }

  /** Disposes every open mount. Configured roots are disposed by the registry. */
  async dispose(): Promise<void> {
    const ids = [...this.#open.keys()].sort((a, b) => b.length - a.length);
    for (const id of ids) {
      await this.close(id);
    }
  }

  async #openMount(rootId: RootId): Promise<Result<VfsProvider, DomainError>> {
    const spec = mountSpecOf(rootId);
    const factory = this.#options.factory;
    if (spec === undefined || factory === undefined) {
      return err(
        domainError("UNSUPPORTED", "Opening files as folders needs a plugin VFS provider", { rootId }),
      );
    }
    const source = await this.provider(spec.source.rootId);
    if (!source.ok) {
      return source;
    }
    const opened = await factory.open({ rootId, spec, source: source.value });
    if (opened.ok) {
      this.#table = ensureMount(this.#table, rootId, this.#options.clock.now());
    }
    return opened;
  }
}
