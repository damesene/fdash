import {
  type DirectoryListing,
  type DomainError,
  domainError,
  type Entry,
  type EntryName,
  err,
  ok,
  type Result,
  type RootCapabilities,
  type RootId,
  unwrap,
  VfsPath,
} from "@fdash-app/domain";
import type { Clock } from "../ports/clock.ts";
import {
  type ByteRange,
  type ByteSource,
  ByteSourceError,
  type Confinement,
  type ListOptions,
  type OpenedContent,
  type VfsProvider,
  type WriteOptions,
} from "../ports/vfs-provider.ts";
import {
  bornOf,
  type CreationTimes,
  chunks,
  concatBytes,
  type DirNode,
  entryOf,
  type FileNode,
  identityOf,
  markChanged,
  type Node,
  reuseIdentity,
  usedBytes,
} from "./in-memory-vfs-nodes.ts";
import { decodeUtf8, encodeUtf8 } from "./utf8.ts";

export interface InMemoryVfsOptions {
  /** A configured root id, or the root directory of a mount. */
  readonly rootId: RootId | VfsPath;
  readonly clock: Clock;
  readonly capabilities?: Partial<RootCapabilities>;
  /** Total bytes the volume can hold; writes beyond it fail with `NO_SPACE`. */
  readonly capacityBytes?: number;
  /** Roots sharing a device id can be moved between with one rename. Defaults to the root id. */
  readonly deviceId?: string;
  /**
   * Lists in pages of at most this many entries, by name (a provider that pages a huge folder);
   * without it every listing is one complete page, as v1 providers do.
   */
  readonly pageSize?: number;
  /**
   * Shows the folder `path` of another in-memory root as this root, like a second mount of the same
   * disk: the same items under other paths, on the same device, but no rename leads across.
   */
  readonly mountOf?: { readonly vfs: InMemoryVfs; readonly path: string };
  /**
   * What `stat` says about identities: `own` ones that differ from every other view of the same items
   * (an overlay or pooled mount and its member folder), or `none` (a filesystem without inodes).
   */
  readonly identities?: "own" | "none";
  /** What `stat` says about creation times; `certain` ones by default. */
  readonly creationTimes?: CreationTimes;
}

/**
 * A complete in-memory `VfsProvider` for tests: a tree of directories, files and symlinks honouring
 * the port's error contract, including read-only roots, case-insensitive roots, a capacity limit,
 * preserved mtime and mode, and moves between roots sharing a device.
 */
export class InMemoryVfs implements VfsProvider {
  readonly root: VfsPath;
  readonly deviceId: string;
  /** Whether this root is a second mount of another one (`mountOf`). */
  readonly isMount: boolean;
  readonly #clock: Clock;
  readonly #capabilities: RootCapabilities;
  readonly #capacity: number | undefined;
  readonly #pageSize: number | undefined;
  readonly #identities: "own" | "none" | undefined;
  readonly #creationTimes: CreationTimes | undefined;
  readonly #root: DirNode;

  constructor(options: InMemoryVfsOptions) {
    this.root = typeof options.rootId === "string" ? VfsPath.root(options.rootId) : options.rootId.rootPath;
    this.isMount = options.mountOf !== undefined;
    this.deviceId = options.deviceId ?? options.mountOf?.vfs.deviceId ?? this.root.rootKey;
    this.#clock = options.clock;
    this.#capacity = options.capacityBytes;
    this.#pageSize = options.pageSize;
    this.#identities = options.identities;
    this.#creationTimes = options.creationTimes;
    this.#capabilities = {
      writable: true,
      caseSensitive: true,
      supportsSymlinks: false,
      supportsPosixPermissions: false,
      ...options.capabilities,
    };
    this.#root = (options.mountOf === undefined
      ? undefined
      : options.mountOf.vfs.#folder(options.mountOf.path)) ?? {
      kind: "directory",
      name: "" as EntryName,
      mtimeMs: this.#clock.now(),
      children: new Map(),
    };
  }

  #folder(pathText: string): DirNode {
    return unwrap(this.#resolveDir(this.#parse(pathText)));
  }

  // ---- test helpers -------------------------------------------------------------------------

  /** Creates a directory and missing parents, bypassing the read-only check. */
  seedDir(pathText: string): this {
    let dir = this.#root;
    for (const name of this.#parse(pathText).segments) {
      const existing = dir.children.get(this.#key(name));
      if (existing !== undefined && existing.kind !== "directory") {
        throw new Error(`seedDir: ${pathText} crosses a non-directory`);
      }
      const next: DirNode = existing ?? {
        kind: "directory",
        name,
        mtimeMs: this.#clock.now(),
        children: new Map(),
      };
      dir.children.set(this.#key(name), next);
      dir = next;
    }
    return this;
  }

  /** Creates a file (and missing parents), bypassing the read-only check. */
  seedFile(pathText: string, content: string | Uint8Array, mtimeMs = this.#clock.now()): this {
    const path = this.#parse(pathText);
    const parent = path.parent();
    const name = path.name;
    if (parent === undefined || name === undefined) {
      throw new Error("seedFile needs a file path");
    }
    this.seedDir(parent.pathText);
    const dir = this.#resolve(parent);
    if (!dir.ok || dir.value.kind !== "directory") {
      throw new Error("seedFile: parent is not a directory");
    }
    const bytes = typeof content === "string" ? encodeUtf8(content) : content;
    dir.value.children.set(this.#key(name), { kind: "file", name, content: bytes, mtimeMs });
    return this;
  }

  /** Changes a file in place: it stays the same item, where `seedFile` puts a new one. */
  editFile(pathText: string, content: string, mtimeMs = this.#clock.now()): void {
    const node = this.#resolve(this.#parse(pathText));
    if (!node.ok || node.value.kind !== "file") throw new Error("editFile: no such file");
    Object.assign(node.value, { content: encodeUtf8(content), mtimeMs });
    markChanged(node.value);
  }

  /**
   * Gives the item at `pathText` the `identity` of a removed one, as filesystems reuse file numbers,
   * and the creation time `born`, where they repeat too.
   */
  reuseIdentity(pathText: string, identity: string, born?: string): void {
    const node = this.#resolve(this.#parse(pathText));
    if (!node.ok) throw new Error("reuseIdentity: no such item");
    reuseIdentity(node.value, identity, born);
  }

  /** Content of a file as text, or `undefined` when it is missing or a directory. */
  readText(pathText: string): string | undefined {
    const node = this.#resolve(this.#parse(pathText));
    return node.ok && node.value.kind === "file" ? decodeUtf8(node.value.content) : undefined;
  }

  exists(pathText: string): boolean {
    return this.#resolve(this.#parse(pathText)).ok;
  }

  // ---- VfsProvider --------------------------------------------------------------------------

  capabilities(): RootCapabilities {
    return this.#capabilities;
  }

  async list(dir: VfsPath, options?: ListOptions): Promise<Result<DirectoryListing, DomainError>> {
    const signal = options?.signal;
    if (signal?.aborted === true) {
      return err(domainError("CANCELLED", "Listing cancelled"));
    }
    const node = this.#resolveDir(dir);
    if (!node.ok) {
      return node;
    }
    const entries = [...node.value.children.values()].map((child) => entryOf(dir.child(child.name), child));
    if (this.#pageSize === undefined) return ok({ entries, complete: true });
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    const start = options?.cursor === undefined ? 0 : Number(options.cursor);
    if (!Number.isInteger(start) || start < 0 || start > entries.length) {
      return err(domainError("VALIDATION_ERROR", "Unknown listing cursor", { path: dir.toString() }));
    }
    const end = Math.min(entries.length, start + Math.min(this.#pageSize, options?.limit ?? this.#pageSize));
    const page = entries.slice(start, end);
    return ok(
      end >= entries.length
        ? { entries: page, complete: true }
        : { entries: page, complete: false, cursor: String(end) },
    );
  }

  async stat(path: VfsPath): Promise<Result<Entry, DomainError>> {
    const node = this.#resolve(path);
    if (!node.ok) return node;
    const identity = this.#identityOf(node.value);
    return ok({
      ...entryOf(path, node.value),
      ...(identity === undefined ? {} : { identity, ...bornOf(node.value, this.#creationTimes) }),
    });
  }

  #identityOf(node: Node): string | undefined {
    if (this.#identities === "none") return undefined;
    return this.#identities === "own" ? `${this.root.rootKey}:${identityOf(node)}` : identityOf(node);
  }

  async folderLineage(dir: VfsPath): Promise<Result<readonly string[], DomainError>> {
    const lineage: string[] = [];
    for (let at: VfsPath | undefined = dir; at !== undefined; at = at.parent()) {
      const node = this.#resolveDir(at);
      if (!node.ok) return node;
      const identity = this.#identityOf(node.value);
      if (identity !== undefined) lineage.push(identity);
    }
    return ok(lineage);
  }

  async read(path: VfsPath, range?: ByteRange): Promise<Result<OpenedContent, DomainError>> {
    const node = this.#resolve(path);
    if (!node.ok) {
      return node;
    }
    if (node.value.kind !== "file") {
      return err(domainError("VALIDATION_ERROR", "Cannot read a directory", { path: path.toString() }));
    }
    const { content, mtimeMs, mode } = node.value;
    const opened = { size: content.byteLength, mtimeMs, ...(mode === undefined ? {} : { mode }) };
    const start = Math.min(range?.start ?? 0, content.byteLength);
    const end = Math.min(range?.end ?? content.byteLength, content.byteLength);
    const slice = content.slice(start, Math.max(start, end));
    // Like a real provider: a range past the end of the file fails when read (it shrank).
    if (range?.end !== undefined && range.end > content.byteLength)
      return ok(Object.assign(shrank(slice), { opened }));
    return ok(Object.assign(chunks(slice), { opened }));
  }

  async freeSpace(): Promise<Result<number | undefined, DomainError>> {
    return ok(this.#capacity === undefined ? undefined : this.#capacity - usedBytes(this.#root));
  }

  async mkdir(path: VfsPath, options?: Confinement): Promise<Result<void, DomainError>> {
    const target = this.#prepareTarget(path, options);
    if (!target.ok) {
      return target;
    }
    const { parent, name } = target.value;
    if (parent.children.has(this.#key(name))) {
      return err(domainError("ALREADY_EXISTS", "Already exists", { path: path.toString() }));
    }
    parent.children.set(this.#key(name), {
      kind: "directory",
      name,
      mtimeMs: this.#clock.now(),
      children: new Map(),
    });
    parent.mtimeMs = this.#clock.now();
    return ok();
  }

  async write(path: VfsPath, data: ByteSource, options: WriteOptions): Promise<Result<void, DomainError>> {
    const target = this.#prepareTarget(path, options);
    if (!target.ok) {
      return target;
    }
    const { parent, name } = target.value;
    const existing = parent.children.get(this.#key(name));
    if (existing !== undefined && (!options.overwrite || existing.kind === "directory")) {
      return err(domainError("ALREADY_EXISTS", "Already exists", { path: path.toString() }));
    }
    const parts: Uint8Array[] = [];
    let size = 0;
    try {
      for await (const chunk of data) {
        if (options.signal?.aborted === true) {
          return err(domainError("CANCELLED", "Write cancelled"));
        }
        parts.push(chunk);
        size += chunk.byteLength;
      }
    } catch (error) {
      // The port's contract: a failing source is an error value, nothing is written.
      if (error instanceof ByteSourceError) return err(error.error);
      throw error;
    }
    if (this.#capacity !== undefined) {
      const freed = existing?.kind === "file" ? existing.content.byteLength : 0;
      if (usedBytes(this.#root) - freed + size > this.#capacity) {
        return err(domainError("NO_SPACE", "Not enough space", { path: path.toString() }));
      }
    }
    const content = concatBytes(parts, size);
    const file: FileNode = { kind: "file", name, content, mtimeMs: options.mtimeMs ?? this.#clock.now() };
    if (options.mode !== undefined && this.#capabilities.supportsPosixPermissions) {
      file.mode = options.mode;
    }
    if (options.mtimeMs !== undefined) markChanged(file);
    parent.children.set(this.#key(name), file);
    parent.mtimeMs = this.#clock.now();
    return ok();
  }

  async symlink(path: VfsPath, target: VfsPath): Promise<Result<void, DomainError>> {
    if (!this.#capabilities.supportsSymlinks) {
      return err(
        domainError("UNSUPPORTED", "This root does not support symlinks", { root: this.root.rootKey }),
      );
    }
    if (target.rootKey !== this.root.rootKey) {
      return err(
        domainError("OUTSIDE_ROOT", "A symlink target must be in the same root", {
          target: target.toString(),
        }),
      );
    }
    const prepared = this.#prepareTarget(path);
    if (!prepared.ok) {
      return prepared;
    }
    const { parent, name } = prepared.value;
    if (parent.children.has(this.#key(name))) {
      return err(domainError("ALREADY_EXISTS", "Already exists", { path: path.toString() }));
    }
    parent.children.set(this.#key(name), { kind: "symlink", name, mtimeMs: this.#clock.now(), target });
    parent.mtimeMs = this.#clock.now();
    return ok();
  }

  async rename(
    from: VfsPath,
    to: VfsPath,
    options: { readonly overwrite: boolean } & Confinement,
  ): Promise<Result<void, DomainError>> {
    const source = this.#prepareTarget(from, options);
    if (!source.ok) {
      return source;
    }
    const node = source.value.parent.children.get(this.#key(source.value.name));
    if (node === undefined) {
      return err(domainError("NOT_FOUND", "Not found", { path: from.toString() }));
    }
    if (from.isAncestorOf(to)) {
      return err(
        domainError("CYCLE", "Cannot move a directory into itself", {
          from: from.toString(),
          to: to.toString(),
        }),
      );
    }
    const target = this.#prepareTarget(to, options);
    if (!target.ok) {
      return target;
    }
    const existing = target.value.parent.children.get(this.#key(target.value.name));
    const sameItem = existing === node;
    if (existing !== undefined && !sameItem && (!options.overwrite || existing.kind === "directory")) {
      return err(domainError("ALREADY_EXISTS", "Already exists", { path: to.toString() }));
    }
    source.value.parent.children.delete(this.#key(source.value.name));
    node.name = target.value.name;
    markChanged(node);
    target.value.parent.children.set(this.#key(target.value.name), node);
    source.value.parent.mtimeMs = this.#clock.now();
    target.value.parent.mtimeMs = this.#clock.now();
    return ok();
  }

  /** Paths given to `sync`, in order (nothing to wait for in memory). */
  readonly synced: string[] = [];

  async sync(paths: readonly VfsPath[]): Promise<Result<void, DomainError>> {
    this.synced.push(...paths.map((path) => path.toString()));
    return ok();
  }

  async remove(path: VfsPath, options: { readonly recursive: boolean }): Promise<Result<void, DomainError>> {
    const target = this.#prepareTarget(path);
    if (!target.ok) {
      return target;
    }
    const { parent, name } = target.value;
    const node = parent.children.get(this.#key(name));
    if (node === undefined) {
      return err(domainError("NOT_FOUND", "Not found", { path: path.toString() }));
    }
    if (node.kind === "directory" && node.children.size > 0 && !options.recursive) {
      return err(
        domainError("IO_ERROR", "Directory is not empty", { path: path.toString(), reason: "notEmpty" }),
      );
    }
    parent.children.delete(this.#key(name));
    parent.mtimeMs = this.#clock.now();
    return ok();
  }

  async dispose(): Promise<void> {
    // Nothing to release in memory.
  }

  /**
   * Moves an item into another in-memory root with one rename, as `RootRegistry.renameAcrossRoots`
   * does for roots on the same device. Used by `InMemoryRootRegistry`.
   */
  async moveTo(
    from: VfsPath,
    target: InMemoryVfs,
    to: VfsPath,
    options: { readonly overwrite: boolean } & Confinement,
  ): Promise<Result<void, DomainError>> {
    const source = this.#prepareTarget(from, options);
    if (!source.ok) {
      return source;
    }
    const node = source.value.parent.children.get(this.#key(source.value.name));
    if (node === undefined) {
      return err(domainError("NOT_FOUND", "Not found", { path: from.toString() }));
    }
    const inserted = target.#insert(to, node, options.overwrite);
    if (!inserted.ok) {
      return inserted;
    }
    source.value.parent.children.delete(this.#key(source.value.name));
    source.value.parent.mtimeMs = this.#clock.now();
    return ok();
  }

  #insert(path: VfsPath, node: Node, overwrite: boolean): Result<void, DomainError> {
    const prepared = this.#prepareTarget(path);
    if (!prepared.ok) {
      return prepared;
    }
    const { parent, name } = prepared.value;
    const existing = parent.children.get(this.#key(name));
    if (existing !== undefined && (!overwrite || existing.kind === "directory")) {
      return err(domainError("ALREADY_EXISTS", "Already exists", { path: path.toString() }));
    }
    node.name = name;
    markChanged(node);
    parent.children.set(this.#key(name), node);
    parent.mtimeMs = this.#clock.now();
    return ok();
  }

  // ---- internals ----------------------------------------------------------------------------

  #parse(pathText: string): VfsPath {
    return unwrap(this.root.resolveText(pathText));
  }

  #key(name: EntryName): string {
    return this.#capabilities.caseSensitive ? name : name.toLowerCase();
  }

  #resolve(path: VfsPath): Result<Node, DomainError> {
    if (path.rootKey !== this.root.rootKey) {
      return err(domainError("OUTSIDE_ROOT", "Path belongs to another root", { path: path.toString() }));
    }
    let node: Node = this.#root;
    for (const name of path.segments) {
      if (node.kind !== "directory") {
        return err(domainError("NOT_A_DIRECTORY", "A parent is not a directory", { path: path.toString() }));
      }
      const child: Node | undefined = node.children.get(this.#key(name));
      if (child === undefined) {
        return err(domainError("NOT_FOUND", "Not found", { path: path.toString() }));
      }
      node = child;
    }
    return ok(node);
  }

  #resolveDir(path: VfsPath): Result<DirNode, DomainError> {
    const node = this.#resolve(path);
    if (!node.ok) {
      return node;
    }
    return node.value.kind === "directory"
      ? ok(node.value)
      : err(domainError("NOT_A_DIRECTORY", "Not a directory", { path: path.toString() }));
  }

  /**
   * Checks writability and resolves the existing parent directory of a path to be changed. With
   * `confineTo`, no item from there to `path` may be a symlink (this fake never follows links in
   * parents anyway; an existing symlink at `path` itself is refused).
   */
  #prepareTarget(
    path: VfsPath,
    confinement?: Confinement,
  ): Result<{ parent: DirNode; name: EntryName }, DomainError> {
    if (confinement?.confineTo !== undefined) {
      if (!confinement.confineTo.contains(path)) {
        return err(
          domainError("PERMISSION_DENIED", "Path is outside the allowed directory", {
            path: path.toString(),
          }),
        );
      }
      const existing = this.#resolve(path);
      if (existing.ok && existing.value.kind === "symlink") {
        return err(domainError("PERMISSION_DENIED", "Path is a symlink", { path: path.toString() }));
      }
    }
    if (!this.#capabilities.writable) {
      return err(domainError("ROOT_READ_ONLY", "Root is read-only", { root: this.root.rootKey }));
    }
    const parentPath = path.parent();
    const name = path.name;
    if (parentPath === undefined || name === undefined) {
      return err(domainError("VALIDATION_ERROR", "The root itself cannot be changed"));
    }
    const parent = this.#resolveDir(parentPath);
    return parent.ok ? ok({ parent: parent.value, name }) : parent;
  }
}

async function* shrank(bytes: Uint8Array): AsyncGenerator<Uint8Array> {
  if (bytes.byteLength > 0) yield bytes;
  throw new ByteSourceError(
    domainError("IO_ERROR", "The file shrank while it was read", { reason: "changed" }),
  );
}
