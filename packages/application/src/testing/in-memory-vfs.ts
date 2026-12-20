import {
  type DirectoryListing,
  type DomainError,
  domainError,
  type Entry,
  type EntryName,
  err,
  isHiddenName,
  ok,
  type Result,
  type RootCapabilities,
  type RootId,
  unwrap,
  VfsPath,
} from "@fdash/domain";
import type { Clock } from "../ports/clock.ts";
import {
  type ByteRange,
  type ByteSource,
  ByteSourceError,
  type Confinement,
  type ListOptions,
  type VfsProvider,
  type WriteOptions,
} from "../ports/vfs-provider.ts";
import { decodeUtf8, encodeUtf8 } from "./utf8.ts";

interface FileNode {
  readonly kind: "file";
  name: EntryName;
  content: Uint8Array;
  mtimeMs: number;
  mode?: number;
}

interface SymlinkNode {
  readonly kind: "symlink";
  name: EntryName;
  mtimeMs: number;
  readonly target: VfsPath;
}

interface DirNode {
  readonly kind: "directory";
  name: EntryName;
  mtimeMs: number;
  readonly children: Map<string, Node>;
}

type Node = FileNode | DirNode | SymlinkNode;

const CHUNK = 64 * 1024;

export interface InMemoryVfsOptions {
  /** A configured root id, or the root directory of a mount. */
  readonly rootId: RootId | VfsPath;
  readonly clock: Clock;
  readonly capabilities?: Partial<RootCapabilities>;
  /** Total bytes the volume can hold; writes beyond it fail with `NO_SPACE`. */
  readonly capacityBytes?: number;
  /** Roots sharing a device id can be moved between with one rename. Defaults to the root id. */
  readonly deviceId?: string;
}

/**
 * A complete in-memory `VfsProvider` for tests: a tree of directories, files and symlinks honouring
 * the port's error contract, including read-only roots, case-insensitive roots, a capacity limit,
 * preserved mtime and mode, and moves between roots sharing a device.
 */
export class InMemoryVfs implements VfsProvider {
  readonly root: VfsPath;
  readonly deviceId: string;
  readonly #clock: Clock;
  readonly #capabilities: RootCapabilities;
  readonly #capacity: number | undefined;
  readonly #root: DirNode;

  constructor(options: InMemoryVfsOptions) {
    this.root = typeof options.rootId === "string" ? VfsPath.root(options.rootId) : options.rootId.rootPath;
    this.deviceId = options.deviceId ?? this.root.rootKey;
    this.#clock = options.clock;
    this.#capacity = options.capacityBytes;
    this.#capabilities = {
      writable: true,
      caseSensitive: true,
      supportsSymlinks: false,
      supportsPosixPermissions: false,
      ...options.capabilities,
    };
    this.#root = {
      kind: "directory",
      name: "" as EntryName,
      mtimeMs: this.#clock.now(),
      children: new Map(),
    };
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
    const entries = [...node.value.children.values()].map((child) =>
      this.#entry(dir.child(child.name), child),
    );
    return ok({ entries, complete: true });
  }

  async stat(path: VfsPath): Promise<Result<Entry, DomainError>> {
    const node = this.#resolve(path);
    return node.ok ? ok(this.#entry(path, node.value)) : node;
  }

  async read(path: VfsPath, range?: ByteRange): Promise<Result<ByteSource, DomainError>> {
    const node = this.#resolve(path);
    if (!node.ok) {
      return node;
    }
    if (node.value.kind !== "file") {
      return err(domainError("VALIDATION_ERROR", "Cannot read a directory", { path: path.toString() }));
    }
    const content = node.value.content;
    const start = Math.min(range?.start ?? 0, content.byteLength);
    const end = Math.min(range?.end ?? content.byteLength, content.byteLength);
    const slice = content.slice(start, Math.max(start, end));
    return ok(chunks(slice));
  }

  async freeSpace(): Promise<Result<number | undefined, DomainError>> {
    return ok(this.#capacity === undefined ? undefined : this.#capacity - this.#used(this.#root));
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
      if (this.#used(this.#root) - freed + size > this.#capacity) {
        return err(domainError("NO_SPACE", "Not enough space", { path: path.toString() }));
      }
    }
    const content = new Uint8Array(size);
    let offset = 0;
    for (const part of parts) {
      content.set(part, offset);
      offset += part.byteLength;
    }
    const file: FileNode = { kind: "file", name, content, mtimeMs: options.mtimeMs ?? this.#clock.now() };
    if (options.mode !== undefined && this.#capabilities.supportsPosixPermissions) {
      file.mode = options.mode;
    }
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
    target.value.parent.children.set(this.#key(target.value.name), node);
    source.value.parent.mtimeMs = this.#clock.now();
    target.value.parent.mtimeMs = this.#clock.now();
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

  #entry(path: VfsPath, node: Node): Entry {
    const name = path.name ?? ("" as EntryName);
    const base = { path, name, mtimeMs: node.mtimeMs, isHidden: path.isRoot ? false : isHiddenName(name) };
    switch (node.kind) {
      case "file":
        return {
          ...base,
          kind: "file",
          size: node.content.byteLength,
          ...(node.mode === undefined ? {} : { mode: node.mode }),
        };
      case "directory":
        return { ...base, kind: "directory", childCount: node.children.size };
      case "symlink":
        return { ...base, kind: "symlink", symlink: { target: node.target } };
    }
  }

  #used(node: Node): number {
    if (node.kind === "file") {
      return node.content.byteLength;
    }
    if (node.kind === "symlink") {
      return 0;
    }
    let total = 0;
    for (const child of node.children.values()) {
      total += this.#used(child);
    }
    return total;
  }
}

async function* chunks(bytes: Uint8Array): AsyncGenerator<Uint8Array> {
  for (let offset = 0; offset < bytes.byteLength; offset += CHUNK) {
    yield bytes.slice(offset, offset + CHUNK);
  }
}
