import {
  type DirectoryListing,
  type DomainError,
  displayName,
  domainError,
  type Entry,
  type EntryName,
  err,
  ok,
  type Result,
  type RootCapabilities,
  type VfsPath,
} from "@fdash-app/domain";
import type { ByteRange, ByteSource, ListOptions, VfsProvider } from "../ports/vfs-provider.ts";
import type { MountCalls, MountEntryInfo } from "./mount-calls.ts";

/** Mounts are read-only in v1; names inside archives are compared exactly. */
const MOUNT_CAPABILITIES: RootCapabilities = {
  writable: false,
  caseSensitive: true,
  supportsSymlinks: false,
  supportsPosixPermissions: false,
};

/**
 * A mounted root (an archive opened as a folder, brief 5.1) as a `VfsProvider`: every read goes to
 * the plugin's provider code through {@link MountCalls}; every mutation fails with `ROOT_READ_ONLY`.
 * Links inside archives have no target, so copies skip them with a warning (brief 7.5).
 */
export class PluginMountProvider implements VfsProvider {
  readonly root: VfsPath;
  readonly #calls: MountCalls;
  /** The source file's modification time, shown for the mount's root folder. */
  readonly #rootMtimeMs: number;

  constructor(root: VfsPath, calls: MountCalls, rootMtimeMs: number) {
    this.root = root;
    this.#calls = calls;
    this.#rootMtimeMs = rootMtimeMs;
  }

  capabilities(): RootCapabilities {
    return MOUNT_CAPABILITIES;
  }

  async list(dir: VfsPath, options: ListOptions = {}): Promise<Result<DirectoryListing, DomainError>> {
    const inside = this.#check(dir);
    if (!inside.ok) return inside;
    if (options.signal?.aborted === true) return err(domainError("CANCELLED", "Listing cancelled"));
    const page = await this.#calls.list(dir.segments, options.cursor);
    if (!page.ok) return page;
    const entries = page.value.entries.map((info) => this.#entry(dir.child(info.name), info));
    return page.value.cursor === undefined
      ? ok({ entries, complete: true })
      : ok({ entries, complete: false, cursor: page.value.cursor });
  }

  async stat(path: VfsPath): Promise<Result<Entry, DomainError>> {
    const inside = this.#check(path);
    if (!inside.ok) return inside;
    if (path.isRoot) {
      const name = path.mount?.source.name ?? ("archive" as EntryName);
      return ok({ path, name, kind: "directory", mtimeMs: this.#rootMtimeMs, isHidden: false });
    }
    const info = await this.#calls.stat(path.segments);
    return info.ok ? ok(this.#entry(path, info.value)) : info;
  }

  /** Items of a mount are nowhere on disk: nothing can lie inside them but the mount itself. */
  folderLineage(): Promise<Result<readonly string[], DomainError>> {
    return Promise.resolve(ok([]));
  }

  async read(path: VfsPath, range?: ByteRange): Promise<Result<ByteSource, DomainError>> {
    const inside = this.#check(path);
    if (!inside.ok) return inside;
    if (path.isRoot) return err(domainError("VALIDATION_ERROR", "Not a file", { path: path.toString() }));
    return this.#calls.read(path.segments, range);
  }

  freeSpace(): Promise<Result<number | undefined, DomainError>> {
    return Promise.resolve(ok(undefined));
  }

  mkdir(path: VfsPath): Promise<Result<void, DomainError>> {
    return this.#readOnly(path);
  }

  write(path: VfsPath): Promise<Result<void, DomainError>> {
    return this.#readOnly(path);
  }

  symlink(path: VfsPath): Promise<Result<void, DomainError>> {
    return this.#readOnly(path);
  }

  rename(path: VfsPath): Promise<Result<void, DomainError>> {
    return this.#readOnly(path);
  }

  sync(): Promise<Result<void, DomainError>> {
    return Promise.resolve(ok());
  }

  remove(path: VfsPath): Promise<Result<void, DomainError>> {
    return this.#readOnly(path);
  }

  dispose(): Promise<void> {
    return this.#calls.close();
  }

  #entry(path: VfsPath, info: MountEntryInfo): Entry {
    return {
      path,
      name: info.name,
      kind: info.kind,
      ...(info.kind === "file" && info.size !== undefined ? { size: info.size } : {}),
      mtimeMs: info.mtimeMs ?? this.#rootMtimeMs,
      isHidden: info.name.startsWith("."),
      ...(info.kind === "symlink" ? { symlink: {} } : {}),
      ...(info.kind === "directory" && info.childCount !== undefined ? { childCount: info.childCount } : {}),
    };
  }

  #check(path: VfsPath): Result<void, DomainError> {
    return path.rootKey === this.root.rootKey
      ? ok()
      : err(domainError("OUTSIDE_ROOT", "The path is not in this mount", { path: path.toString() }));
  }

  #readOnly(path: VfsPath): Promise<Result<void, DomainError>> {
    return Promise.resolve(
      err(
        domainError("ROOT_READ_ONLY", `'${displayName(this.root.mount?.source.name ?? "")}' is read-only`, {
          path: path.toString(),
        }),
      ),
    );
  }
}
