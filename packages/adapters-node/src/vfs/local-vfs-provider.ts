import type { Stats } from "node:fs";
import { lstat, open, readdir, realpath, statfs } from "node:fs/promises";
import { sep } from "node:path";
import type { ByteRange, ByteSource, CancellationSignal, ListOptions, VfsProvider } from "@fdash/application";
import {
  type DirectoryListing,
  type DomainError,
  domainError,
  type Entry,
  type EntryName,
  entryNameFromBytes,
  entryNameToBytes,
  err,
  isHiddenName,
  ok,
  parseEntryName,
  type Result,
  type RootCapabilities,
  VfsPath,
} from "@fdash/domain";
import { fsError } from "./fs-error.ts";
import { platformNameProblem } from "./platform-names.ts";

const SEPARATOR = Buffer.from(sep);
/** `lstat` calls in flight while listing; enough to hide latency, few enough for slow disks. */
const LIST_CONCURRENCY = 64;
const READ_CHUNK = 256 * 1024;

export interface LocalVfsProviderOptions {
  /** The VfsPath of the root directory (a configured root). */
  readonly root: VfsPath;
  /** The root directory on this machine. Only this adapter ever sees it. */
  readonly osPath: string;
  readonly capabilities: RootCapabilities;
  readonly platform?: NodeJS.Platform;
}

/**
 * A configured root on the local filesystem (brief 5, 12).
 *
 * Paths are built as `Buffer`s from the root's real path and the names' original bytes
 * (`entryNameToBytes`), so names that are not valid UTF-8 survive; names come back from `readdir`
 * as bytes too. Every call resolves the real path and checks it is inside the root's real path
 * (`OUTSIDE_ROOT` otherwise), so a symlink that leaves the root, also one swapped in on disk later,
 * is never followed out. Node has no `openat`, so a swap between check and use remains possible;
 * reads re-check the opened file (ADR-0004).
 *
 * M1 scope: the read side. Mutation primitives answer `UNSUPPORTED` until the job runtime (M3).
 */
export class LocalVfsProvider implements VfsProvider {
  readonly root: VfsPath;
  readonly #osRoot: string;
  readonly #capabilities: RootCapabilities;
  readonly #platform: NodeJS.Platform;
  #realRoot: Buffer | undefined;

  constructor(options: LocalVfsProviderOptions) {
    this.root = options.root;
    this.#osRoot = options.osPath;
    this.#capabilities = options.capabilities;
    this.#platform = options.platform ?? process.platform;
  }

  capabilities(): RootCapabilities {
    return this.#capabilities;
  }

  async list(dir: VfsPath, options?: ListOptions): Promise<Result<DirectoryListing, DomainError>> {
    if (options?.cursor !== undefined) {
      return err(domainError("VALIDATION_ERROR", "Unknown listing cursor", { path: dir.toString() }));
    }
    const resolved = await this.#resolve(dir);
    if (!resolved.ok) return resolved;
    const realDir = resolved.value;
    let names: Buffer[];
    try {
      names = await readdir(realDir, { encoding: "buffer" });
    } catch (error) {
      return err(fsError(error, dir.toString()));
    }
    if (cancelled(options?.signal)) {
      return err(domainError("CANCELLED", "Listing cancelled", { path: dir.toString() }));
    }
    const entries: Entry[] = [];
    let next = 0;
    let failure: DomainError | undefined;
    const worker = async (): Promise<void> => {
      while (next < names.length && failure === undefined) {
        const raw = names[next];
        next += 1;
        if (raw === undefined) return;
        if (cancelled(options?.signal)) {
          failure = domainError("CANCELLED", "Listing cancelled", { path: dir.toString() });
          return;
        }
        const name = entryNameFromBytes(raw);
        if (!name.ok) continue; // "." and ".." never come from readdir; nothing else fails.
        const entry = await this.#entry(dir.child(name.value), name.value, join(realDir, raw));
        // An item removed between readdir and lstat is simply not listed.
        if (entry.ok) entries.push(entry.value);
        else if (entry.error.code !== "NOT_FOUND") failure = entry.error;
      }
    };
    await Promise.all(Array.from({ length: Math.min(LIST_CONCURRENCY, names.length) }, worker));
    if (failure !== undefined) return err(failure);
    return ok({ entries, complete: true });
  }

  async stat(path: VfsPath): Promise<Result<Entry, DomainError>> {
    const name = path.name;
    if (name === undefined) {
      const real = await this.#resolve(path);
      if (!real.ok) return real;
      try {
        return ok(this.#toEntry(path, rootName(path), await lstat(real.value), undefined));
      } catch (error) {
        return err(fsError(error, path.toString()));
      }
    }
    const parent = path.parent();
    if (parent === undefined) return err(domainError("NOT_FOUND", "No parent", { path: path.toString() }));
    const realParent = await this.#resolve(parent);
    if (!realParent.ok) return realParent;
    const bytes = this.#nameBytes(name, path);
    if (!bytes.ok) return bytes;
    return this.#entry(path, name, join(realParent.value, bytes.value));
  }

  async read(path: VfsPath, range?: ByteRange): Promise<Result<ByteSource, DomainError>> {
    const start = range?.start ?? 0;
    const end = range?.end;
    if (
      !Number.isSafeInteger(start) ||
      start < 0 ||
      (end !== undefined && (!Number.isSafeInteger(end) || end < start))
    ) {
      return err(domainError("VALIDATION_ERROR", "Invalid byte range", { path: path.toString() }));
    }
    const real = await this.#resolve(path);
    if (!real.ok) return real;
    let handle: Awaited<ReturnType<typeof open>>;
    try {
      handle = await open(real.value, "r");
    } catch (error) {
      return err(fsError(error, path.toString()));
    }
    try {
      const stats = await handle.stat();
      if (!stats.isFile()) {
        await handle.close();
        return err(domainError("VALIDATION_ERROR", "Not a file", { path: path.toString() }));
      }
      // The opened file must still be the checked one: a swap after the check is refused.
      const again = await this.#resolve(path);
      const recheck = again.ok ? await lstat(again.value) : undefined;
      if (recheck === undefined || recheck.ino !== stats.ino || recheck.dev !== stats.dev) {
        await handle.close();
        return err(
          domainError("OUTSIDE_ROOT", "The file changed while it was opened", { path: path.toString() }),
        );
      }
    } catch (error) {
      await handle.close();
      return err(fsError(error, path.toString()));
    }
    return ok(readChunks(handle, start, end));
  }

  async freeSpace(): Promise<Result<number | undefined, DomainError>> {
    const real = await this.#realRootPath();
    if (!real.ok) return real;
    try {
      const stats = await statfs(real.value);
      return ok(stats.bavail * stats.bsize);
    } catch (error) {
      return err(fsError(error, this.root.toString()));
    }
  }

  async mkdir(path: VfsPath): Promise<Result<void, DomainError>> {
    return notYet(path);
  }

  async write(path: VfsPath): Promise<Result<void, DomainError>> {
    return notYet(path);
  }

  async symlink(path: VfsPath): Promise<Result<void, DomainError>> {
    return notYet(path);
  }

  async rename(from: VfsPath): Promise<Result<void, DomainError>> {
    return notYet(from);
  }

  async remove(path: VfsPath): Promise<Result<void, DomainError>> {
    return notYet(path);
  }

  async dispose(): Promise<void> {
    // Local access holds no long-lived handles.
  }

  /** Real path of the root directory, computed once. */
  async #realRootPath(): Promise<Result<Buffer, DomainError>> {
    if (this.#realRoot === undefined) {
      try {
        this.#realRoot = await realpath(this.#osRoot, { encoding: "buffer" });
      } catch (error) {
        return err(fsError(error, this.root.toString()));
      }
    }
    return ok(this.#realRoot);
  }

  /** Bytes of `name`, or `INVALID_NAME` when this platform cannot store it. */
  #nameBytes(name: EntryName, path: VfsPath): Result<Buffer, DomainError> {
    const bytes = Buffer.from(entryNameToBytes(name));
    const problem = platformNameProblem(bytes, this.#platform);
    return problem === undefined
      ? ok(bytes)
      : err(domainError("INVALID_NAME", `The name ${problem}`, { path: path.toString() }));
  }

  /**
   * The real path of `path`, following symlinks, checked to be inside the root's real path. Every
   * component is checked by the final real path: a link anywhere on the way that leaves the root
   * makes the result `OUTSIDE_ROOT`.
   */
  async #resolve(path: VfsPath): Promise<Result<Buffer, DomainError>> {
    if (path.rootKey !== this.root.rootKey) {
      return err(domainError("VALIDATION_ERROR", "Path belongs to another root", { path: path.toString() }));
    }
    const realRoot = await this.#realRootPath();
    if (!realRoot.ok) return realRoot;
    let joined = realRoot.value;
    for (const segment of path.segments) {
      const bytes = this.#nameBytes(segment, path);
      if (!bytes.ok) return bytes;
      joined = join(joined, bytes.value);
    }
    let real: Buffer;
    try {
      real = await realpath(joined, { encoding: "buffer" });
    } catch (error) {
      return err(fsError(error, path.toString()));
    }
    return isInside(real, realRoot.value)
      ? ok(real)
      : err(domainError("OUTSIDE_ROOT", "The path leads outside its root", { path: path.toString() }));
  }

  /** `lstat` of one item whose parent is already checked; a symlink gets its target when inside. */
  async #entry(path: VfsPath, name: EntryName, osPath: Buffer): Promise<Result<Entry, DomainError>> {
    let stats: Stats;
    try {
      stats = await lstat(osPath);
    } catch (error) {
      return err(fsError(error, path.toString()));
    }
    let target: VfsPath | undefined;
    if (stats.isSymbolicLink()) {
      target = await this.#symlinkTarget(osPath);
    }
    return ok(this.#toEntry(path, name, stats, stats.isSymbolicLink() ? { target } : undefined));
  }

  async #symlinkTarget(osPath: Buffer): Promise<VfsPath | undefined> {
    const realRoot = this.#realRoot;
    if (realRoot === undefined) return undefined;
    try {
      const real = await realpath(osPath, { encoding: "buffer" });
      if (!isInside(real, realRoot)) return undefined;
      const segments: EntryName[] = [];
      for (const part of splitBuffer(real.subarray(realRoot.length), SEPARATOR)) {
        const segment = entryNameFromBytes(part);
        if (!segment.ok) return undefined;
        segments.push(segment.value);
      }
      return VfsPath.inTree(this.root, segments);
    } catch {
      return undefined; // Broken link or loop: no target.
    }
  }

  #toEntry(
    path: VfsPath,
    name: EntryName,
    stats: Stats,
    symlink: { readonly target: VfsPath | undefined } | undefined,
  ): Entry {
    const kind = stats.isFile()
      ? "file"
      : stats.isDirectory()
        ? "directory"
        : stats.isSymbolicLink()
          ? "symlink"
          : "other";
    return {
      path,
      name,
      kind,
      ...(kind === "file" ? { size: stats.size } : {}),
      mtimeMs: Math.floor(stats.mtimeMs),
      ...(this.#capabilities.supportsPosixPermissions ? { mode: stats.mode & 0o7777 } : {}),
      isHidden: isHiddenName(name),
      ...(symlink === undefined
        ? {}
        : { symlink: symlink.target === undefined ? {} : { target: symlink.target } }),
    };
  }
}

function notYet(path: VfsPath): Result<never, DomainError> {
  return err(
    domainError("UNSUPPORTED", "File changes arrive with background jobs (M3)", { path: path.toString() }),
  );
}

function cancelled(signal: CancellationSignal | undefined): boolean {
  return signal?.aborted === true;
}

function join(dir: Buffer, name: Buffer): Buffer {
  return dir.at(-1) === SEPARATOR[0] ? Buffer.concat([dir, name]) : Buffer.concat([dir, SEPARATOR, name]);
}

function isInside(real: Buffer, root: Buffer): boolean {
  if (real.equals(root)) return true;
  const prefix = root.at(-1) === SEPARATOR[0] ? root : Buffer.concat([root, SEPARATOR]);
  return real.length > prefix.length && real.subarray(0, prefix.length).equals(prefix);
}

function splitBuffer(buffer: Buffer, separator: Buffer): Buffer[] {
  const parts: Buffer[] = [];
  let start = 0;
  for (;;) {
    const index = buffer.indexOf(separator, start);
    if (index === -1) {
      if (start < buffer.length) parts.push(buffer.subarray(start));
      return parts;
    }
    if (index > start) parts.push(buffer.subarray(start, index));
    start = index + separator.length;
  }
}

/** The root directory's own name in `stat` of a root: its id (the UI shows the label). */
function rootName(path: VfsPath): EntryName {
  const name = parseEntryName(path.rootId);
  if (!name.ok) throw new Error(`Root id '${path.rootId}' is not a valid name`); // ids are [a-z0-9-]
  return name.value;
}

async function* readChunks(
  handle: Awaited<ReturnType<typeof open>>,
  start: number,
  end: number | undefined,
): AsyncGenerator<Uint8Array> {
  try {
    let position = start;
    for (;;) {
      const want = end === undefined ? READ_CHUNK : Math.min(READ_CHUNK, end - position);
      if (want <= 0) return;
      const buffer = Buffer.allocUnsafe(want);
      const { bytesRead } = await handle.read(buffer, 0, want, position);
      if (bytesRead === 0) return;
      position += bytesRead;
      yield buffer.subarray(0, bytesRead);
    }
  } finally {
    await handle.close();
  }
}
