import {
  type DomainError,
  domainError,
  type EntryName,
  err,
  mountChain,
  ok,
  type Result,
  type UserIdentity,
  type VfsPath,
} from "@fdash-app/domain";
import type { PluginGuestCall, PluginGuestResults } from "../ports/plugin-host-pool.ts";
import type { PluginRegistry } from "../ports/plugin-registry.ts";
import type { MountOpenRequest, PluginVfsProviderFactory } from "../ports/plugin-vfs-provider-factory.ts";
import type { RootRegistry } from "../ports/root-registry.ts";
import type { ByteRange, ByteSource, VfsProvider } from "../ports/vfs-provider.ts";
import {
  MOUNT_CLOSED_REASON,
  type MountCalls,
  type MountHandle,
  SOURCE_CHANGED_REASON,
} from "./mount-calls.ts";
import { PluginMountProvider } from "./plugin-mount-provider.ts";

/** Calls into plugin hosts (`PluginHostCoordinator`), as far as mounts need them. */
export interface MountHostCalls {
  call<C extends PluginGuestCall>(
    pluginId: string,
    call: C,
    caller: UserIdentity,
  ): Promise<Result<PluginGuestResults[C["method"]], DomainError>>;
  /** Keeps the plugin's host running while a file streams out after the call returned. */
  lease(pluginId: string): () => void;
}

export interface PluginMountFactoryDeps {
  readonly plugins: Pick<PluginRegistry, "vfsProviders">;
  readonly hosts: MountHostCalls;
  /** Configured roots: where the outermost source of a mount is watched (stat on each listing). */
  readonly roots: RootRegistry;
  /** Whom provider calls act for; mounts are shared, so the instance owner in v1 (ADR-0020). */
  readonly caller: UserIdentity;
  /** A mount's outermost source changed or vanished: the mount must close (`sourceChanged`). */
  readonly onSourceChanged?: (root: VfsPath) => void | Promise<void>;
}

/**
 * Opens files as folders through the VFS providers of enabled plugins, in their plugin hosts
 * (brief 8.6, ADR-0003). The core numbers the mounts and serves the plugin's `source.read` from
 * the provider of the root holding the source file, so archives nest. A host restarted meanwhile
 * (idle shutdown, a crash) has forgotten the mount: it is opened again and the call repeated.
 * Watching works through the outermost source (brief 9): every listing compares its size and
 * modification time with those seen at the open; a change closes the mount.
 */
export class PluginMountFactory implements PluginVfsProviderFactory {
  readonly #deps: PluginMountFactoryDeps;
  #nextMount = 1;

  constructor(deps: PluginMountFactoryDeps) {
    this.#deps = deps;
  }

  async open(request: MountOpenRequest): Promise<Result<VfsProvider, DomainError>> {
    const { spec, root } = request;
    const declarations = await this.#deps.plugins.vfsProviders();
    if (!declarations.ok) return declarations;
    const declaration = declarations.value.find((candidate) => candidate.providerId === spec.providerId);
    if (declaration === undefined) {
      return err(
        domainError("NOT_FOUND", `No enabled plugin opens files with '${spec.providerId}'`, {
          providerId: spec.providerId,
        }),
      );
    }
    const source = await request.source.stat(spec.source);
    if (!source.ok) return source;
    if (source.value.kind !== "file" || source.value.size === undefined) {
      return err(domainError("VALIDATION_ERROR", "Only a file can be opened as a folder"));
    }
    const watched = await this.#outermost(root);
    if (!watched.ok) return watched;
    const pluginId = declaration.pluginId;
    const shortId = spec.providerId.slice(pluginId.length + 1);
    const sourceSize = source.value.size;
    const handle: MountHandle = {
      id: this.#mountId(),
      source: {
        read: (offset, length) => request.source.read(spec.source, { start: offset, end: offset + length }),
      },
    };
    const sourceName = spec.source.name ?? ("archive" as EntryName);
    const openMount = () =>
      this.#call(pluginId, {
        method: "vfs.open",
        mount: handle,
        providerId: shortId,
        sourceName,
        sourceSize,
      });
    const opened = await openMount();
    if (!opened.ok) return err(openFailure(opened.error, sourceName));
    const calls = new HostMountCalls(this.#deps, pluginId, handle, openMount, async () => {
      const now = await this.#outermost(root);
      const changed = !now.ok || now.value !== watched.value;
      if (changed) await this.#deps.onSourceChanged?.(root);
      return changed;
    });
    return ok(new PluginMountProvider(root, calls, source.value.mtimeMs));
  }

  #call<C extends PluginGuestCall>(pluginId: string, call: C) {
    return this.#deps.hosts.call(pluginId, call, this.#deps.caller);
  }

  #mountId(): number {
    const id = this.#nextMount;
    this.#nextMount = id >= 4_294_967_295 ? 1 : id + 1;
    return id;
  }

  /** Size and modification time of the file in a configured root that the mount chain starts at. */
  async #outermost(root: VfsPath): Promise<Result<string, DomainError>> {
    const outer = mountChain(root)[0]?.source;
    if (outer === undefined) return err(domainError("VALIDATION_ERROR", "Not a mounted root"));
    const provider = this.#deps.roots.provider(outer.rootId);
    if (!provider.ok) return provider;
    const entry = await provider.value.stat(outer);
    return entry.ok ? ok(`${entry.value.size ?? -1}:${entry.value.mtimeMs}`) : entry;
  }
}

/** The provider calls of one mount in its plugin host, opening it again after a host restart. */
class HostMountCalls implements MountCalls {
  readonly #deps: PluginMountFactoryDeps;
  readonly #pluginId: string;
  readonly #handle: MountHandle;
  readonly #reopen: () => Promise<Result<undefined, DomainError>>;
  readonly #sourceChanged: () => Promise<boolean>;

  constructor(
    deps: PluginMountFactoryDeps,
    pluginId: string,
    handle: MountHandle,
    reopen: () => Promise<Result<undefined, DomainError>>,
    sourceChanged: () => Promise<boolean>,
  ) {
    this.#deps = deps;
    this.#pluginId = pluginId;
    this.#handle = handle;
    this.#reopen = reopen;
    this.#sourceChanged = sourceChanged;
  }

  stat(path: readonly EntryName[]) {
    return this.#run({ method: "vfs.stat", mount: this.#handle, path });
  }

  async list(path: readonly EntryName[], cursor?: string) {
    if (cursor === undefined && (await this.#sourceChanged())) {
      return err(
        domainError("NOT_FOUND", "The archive changed or was removed; it was closed", {
          reason: SOURCE_CHANGED_REASON,
        }),
      );
    }
    return this.#run({
      method: "vfs.listDir",
      mount: this.#handle,
      path,
      ...(cursor === undefined ? {} : { cursor }),
    });
  }

  async read(path: readonly EntryName[], range?: ByteRange): Promise<Result<ByteSource, DomainError>> {
    const data = await this.#run({
      method: "vfs.read",
      mount: this.#handle,
      path,
      ...(range === undefined ? {} : { range }),
    });
    return data.ok ? ok(leased(data.value, this.#deps.hosts.lease(this.#pluginId))) : data;
  }

  async close(): Promise<void> {
    await this.#deps.hosts.call(
      this.#pluginId,
      { method: "vfs.close", mount: this.#handle },
      this.#deps.caller,
    );
  }

  async #run<C extends PluginGuestCall>(
    call: C,
  ): Promise<Result<PluginGuestResults[C["method"]], DomainError>> {
    const first = await this.#deps.hosts.call(this.#pluginId, call, this.#deps.caller);
    if (first.ok || first.error.details?.reason !== MOUNT_CLOSED_REASON) return first;
    const reopened = await this.#reopen();
    if (!reopened.ok) return reopened;
    return this.#deps.hosts.call(this.#pluginId, call, this.#deps.caller);
  }
}

/** Releases the host leases once the consumer finished or abandoned the bytes. */
function leased(source: ByteSource, release: () => void): ByteSource {
  return {
    async *[Symbol.asyncIterator]() {
      try {
        yield* source;
      } finally {
        release();
      }
    },
  };
}

/** A provider that cannot read the file says the file is not in its format (`UNSUPPORTED`). */
function openFailure(error: DomainError, name: EntryName): DomainError {
  const reason = error.details?.reason;
  if (reason === "invalidInput" || reason === "unsupported") {
    return domainError("UNSUPPORTED", `'${name}' cannot be opened: ${error.message}`, error.details);
  }
  return error;
}
