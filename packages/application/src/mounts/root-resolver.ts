import {
  type DomainError,
  domainError,
  err,
  type MountSpec,
  ok,
  type Result,
  type Root,
  type RootKey,
  VfsPath,
} from "@fdash-app/domain";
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

/** The mounts `root` lies in, innermost first. */
function* mountChainOf(root: VfsPath): Generator<MountSpec> {
  for (let mount = root.mount; mount !== undefined; mount = mount.source.mount) yield mount;
}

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
 * `PluginVfsProviderFactory` and kept alive by the {@link MountTable} model. Because a path inside a
 * mount names its source and provider, any path, including one restored from a tab after a restart,
 * resolves without prior registration (ADR-0004). Every method accepts any path in the tree.
 */
export class RootResolver {
  readonly #options: RootResolverOptions;
  #table: MountTable = EMPTY_MOUNT_TABLE;
  readonly #open = new Map<RootKey, Promise<Result<VfsProvider, DomainError>>>();

  constructor(options: RootResolverOptions) {
    this.#options = options;
  }

  /** Configured roots, in configuration order. Mounts are not listed. */
  configuredRoots(): readonly Root[] {
    return this.#options.registry.list();
  }

  /** The provider of the tree `path` is in, opening its mount (and outer mounts) when needed. */
  async provider(path: VfsPath): Promise<Result<VfsProvider, DomainError>> {
    if (path.mount === undefined) {
      return this.#options.registry.provider(path.rootId);
    }
    const key = path.rootKey;
    const pending = this.#open.get(key);
    if (pending !== undefined) {
      return pending;
    }
    const opening = this.#openMount(path.rootPath);
    this.#open.set(key, opening);
    const result = await opening;
    if (!result.ok) {
      this.#open.delete(key);
    }
    return result;
  }

  /** The root `path` is in, as the UI shows it; a mount is labelled with its source file's name. */
  async root(path: VfsPath): Promise<Result<Root, DomainError>> {
    const mount = path.mount;
    if (mount === undefined) {
      const root = this.configuredRoots().find((candidate) => candidate.path.rootId === path.rootId);
      return root === undefined
        ? err(domainError("NOT_FOUND", "Unknown root", { rootId: path.rootId }))
        : ok(root);
    }
    const provider = await this.provider(path);
    if (!provider.ok) {
      return provider;
    }
    return ok({
      path: path.rootPath,
      label: mount.source.name ?? path.rootKey,
      capabilities: provider.value.capabilities(),
    });
  }

  /** Opens a file as a folder for `holder` and returns the mounted root. */
  async mount(spec: MountSpec, holder: MountHolder): Promise<Result<Root, DomainError>> {
    const rootPath = VfsPath.mountRoot(spec);
    if (!rootPath.ok) {
      return rootPath;
    }
    const root = await this.root(rootPath.value);
    if (root.ok) {
      this.#table = acquireMount(this.#table, rootPath.value, holder);
    }
    return root;
  }

  /** A job reading from mounted roots holds them until {@link release}. */
  acquire(path: VfsPath, holder: MountHolder): void {
    this.#table = acquireMount(this.#table, path, holder);
  }

  release(holder: MountHolder): void {
    this.#table = releaseHolder(this.#table, holder, this.#options.clock.now());
  }

  /** Paths a client's tabs show (mounts are taken from them); empty when the client disconnects. */
  setClientMounts(clientId: string, paths: readonly VfsPath[]): void {
    this.#table = setClientMounts(this.#table, clientId, paths, this.#options.clock.now());
  }

  /** Disposes mounts unused for longer than the grace period. Returns their root directories. */
  async sweep(): Promise<readonly VfsPath[]> {
    const closed: VfsPath[] = [];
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
  async close(path: VfsPath): Promise<readonly VfsPath[]> {
    const root = path.rootPath;
    const { table, removed } = removeMount(this.#table, root, this.#options.clock.now());
    this.#table = table;
    const roots = removed.length === 0 ? [root] : removed;
    for (const item of roots) {
      const opened = this.#open.get(item.rootKey);
      this.#open.delete(item.rootKey);
      const provider = opened === undefined ? undefined : await opened;
      if (provider?.ok === true) {
        await provider.value.dispose();
      }
    }
    return roots;
  }

  /**
   * Closes every open mount whose provider belongs to `pluginId` (the plugin was disabled or
   * removed), with the mounts nested in them. Returns the closed root directories.
   */
  async closeMountsOf(pluginId: string): Promise<readonly VfsPath[]> {
    const prefix = `${pluginId}.`;
    const closed: VfsPath[] = [];
    const ofPlugin = (root: VfsPath) =>
      [...mountChainOf(root)].some((spec) => spec.providerId.startsWith(prefix));
    for (;;) {
      const roots = [...this.#table.entries.values()].map((entry) => entry.root);
      const next = roots.filter((root) => ofPlugin(root)).sort((a, b) => a.mountDepth - b.mountDepth)[0];
      if (next === undefined) return closed;
      closed.push(...(await this.close(next)));
    }
  }

  /** Mounts currently tracked (for diagnostics and tests). */
  get mountTable(): MountTable {
    return this.#table;
  }

  /** Disposes every open mount. Configured roots are disposed by the registry. */
  async dispose(): Promise<void> {
    const opened = await Promise.all([...this.#open.values()]);
    const roots = opened.flatMap((result) => (result.ok ? [result.value.root] : []));
    for (const root of roots.sort((a, b) => b.mountDepth - a.mountDepth)) {
      await this.close(root);
    }
  }

  async #openMount(root: VfsPath): Promise<Result<VfsProvider, DomainError>> {
    const spec = root.mount;
    const factory = this.#options.factory;
    if (spec === undefined || factory === undefined) {
      return err(
        domainError("UNSUPPORTED", "Opening files as folders needs a plugin VFS provider", {
          root: root.rootKey,
        }),
      );
    }
    // Hold the outer mounts while this one opens, so a sweep cannot dispose the provider it reads
    // through (the new mount holds them itself once it is recorded).
    const opening: MountHolder = { kind: "client", id: `\u0000opening:${root.rootKey}` };
    this.#table = acquireMount(this.#table, spec.source, opening);
    try {
      const source = await this.provider(spec.source);
      if (!source.ok) {
        return source;
      }
      const opened = await factory.open({ root, spec, source: source.value });
      if (opened.ok) {
        this.#table = ensureMount(this.#table, root, this.#options.clock.now());
      }
      return opened;
    } finally {
      this.release(opening);
    }
  }
}
