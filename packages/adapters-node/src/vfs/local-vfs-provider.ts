import type { Stats } from "node:fs";
import { constants } from "node:fs";
import { type FileHandle, lstat, open, readdir, readlink, realpath, statfs } from "node:fs/promises";
import { dirname } from "node:path";
import {
  type ByteRange,
  type ByteSource,
  ByteSourceError,
  type CancellationSignal,
  type Clock,
  type Confinement,
  type ListOptions,
  type VfsProvider,
  type WriteOptions,
} from "@fdash/application";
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
import { SystemClock } from "../system/system-clock.ts";
import { type ChildCountLimits, countDirectChildren, DEFAULT_CHILD_COUNT_LIMITS } from "./child-counts.ts";
import { fsError } from "./fs-error.ts";
import { LocalMutations, type Location, type MutationHost } from "./local-mutations.ts";
import { isInside, joinOs as join, SEPARATOR, splitOs as splitBuffer } from "./os-path.ts";
import { platformNameProblem } from "./platform-names.ts";

/** `lstat` calls in flight while listing; enough to hide latency, few enough for slow disks. */
const LIST_CONCURRENCY = 64;
const READ_CHUNK = 256 * 1024;
/** Read-only; `O_NONBLOCK` so a FIFO swapped in never blocks a thread (refused as "not a file"). */
const OPEN_FLAGS = constants.O_RDONLY | (constants.O_NONBLOCK ?? 0);

export interface LocalVfsProviderOptions {
  /** The VfsPath of the root directory (a configured root). */
  readonly root: VfsPath;
  /** The root directory on this machine. Only this adapter ever sees it. */
  readonly osPath: string;
  readonly capabilities: RootCapabilities;
  readonly platform?: NodeJS.Platform;
  /** Time source for the child count budget; the system clock by default. */
  readonly clock?: Clock;
  /** Limits of counting the children of listed folders ({@link countDirectChildren}). */
  readonly childCounts?: ChildCountLimits;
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
 * Changes go through {@link LocalMutations}, which uses `locate`, `resolve` and `realRoot` (adapter
 * internals, not part of the port; `LocalRootRegistry` uses them for moves between roots).
 */
export class LocalVfsProvider implements VfsProvider, MutationHost {
  readonly root: VfsPath;
  readonly #osRoot: string;
  readonly #capabilities: RootCapabilities;
  readonly #platform: NodeJS.Platform;
  readonly #mutations: LocalMutations;
  readonly #clock: Clock;
  readonly #childCountLimits: ChildCountLimits;

  constructor(options: LocalVfsProviderOptions) {
    this.root = options.root;
    this.#osRoot = options.osPath;
    this.#capabilities = options.capabilities;
    this.#platform = options.platform ?? process.platform;
    this.#mutations = new LocalMutations(this);
    this.#clock = options.clock ?? new SystemClock();
    this.#childCountLimits = options.childCounts ?? DEFAULT_CHILD_COUNT_LIMITS;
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
    const counted = await this.#withChildCounts(entries, realDir, options?.signal);
    if (cancelled(options?.signal)) {
      return err(domainError("CANCELLED", "Listing cancelled", { path: dir.toString() }));
    }
    // The directory may have been swapped for a link out of the root while it was read (M1-04).
    const again = await this.#resolve(dir);
    if (!again.ok) return again;
    if (!again.value.equals(realDir)) {
      return err(
        domainError("IO_ERROR", "The folder changed while it was listed", {
          path: dir.toString(),
          reason: "changed",
        }),
      );
    }
    // Stable order between calls (by name, code unit order); clients sort as the user chooses.
    counted.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    return ok({ entries: counted, complete: true });
  }

  /** `entries` with `childCount` on the folders that could be counted in time (best effort). */
  async #withChildCounts(
    entries: readonly Entry[],
    realDir: Buffer,
    signal: CancellationSignal | undefined,
  ): Promise<Entry[]> {
    const dirs = entries.filter((entry) => entry.kind === "directory");
    const counts = await countDirectChildren(
      dirs.map((entry) => join(realDir, Buffer.from(entryNameToBytes(entry.name)))),
      { clock: this.#clock, limits: this.#childCountLimits, signal },
    );
    const byEntry = new Map<Entry, number>();
    dirs.forEach((entry, index) => {
      const count = counts[index];
      if (count !== undefined) byEntry.set(entry, count);
    });
    return entries.map((entry) => {
      const childCount = byEntry.get(entry);
      return childCount === undefined ? entry : { ...entry, childCount };
    });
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
    const entry = await this.#entry(path, name, join(realParent.value, bytes.value));
    const again = await this.#resolve(parent);
    if (!again.ok) return again;
    if (!again.value.equals(realParent.value)) {
      return err(
        domainError("IO_ERROR", "The folder changed during the lookup", {
          path: path.toString(),
          reason: "changed",
        }),
      );
    }
    return entry;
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
    const checked = await this.#openChecked(path);
    if (!checked.ok) return checked;
    const identity = checked.value;
    await identity.handle.close();
    // Nothing stays open until the consumer starts reading, so a source that is dropped unread
    // leaks no handle (M1-07); the reopened file must be the one checked here.
    return ok(
      readChunks(
        async () => {
          const reopened = await this.#openChecked(path);
          if (!reopened.ok) throw new ByteSourceError(reopened.error);
          if (reopened.value.ino !== identity.ino || reopened.value.dev !== identity.dev) {
            await reopened.value.handle.close();
            throw new ByteSourceError(
              domainError("IO_ERROR", "The file was replaced before it was read", {
                path: path.toString(),
                reason: "changed",
              }),
            );
          }
          return reopened.value.handle;
        },
        start,
        end,
      ),
    );
  }

  /** Opens a regular file inside the root without blocking on FIFOs, checked after opening. */
  async #openChecked(
    path: VfsPath,
  ): Promise<
    Result<{ readonly handle: FileHandle; readonly ino: number; readonly dev: number }, DomainError>
  > {
    const real = await this.#resolve(path);
    if (!real.ok) return real;
    let handle: FileHandle;
    try {
      handle = await open(real.value, OPEN_FLAGS);
    } catch (error) {
      return err(fsError(error, path.toString()));
    }
    try {
      const stats = await handle.stat();
      if (!stats.isFile()) {
        await handle.close();
        return err(domainError("VALIDATION_ERROR", "Not a file", { path: path.toString() }));
      }
      // A link swapped in between the check and the open is refused: the path must still lead to
      // the opened file inside the root.
      const again = await this.#resolve(path);
      const recheck = again.ok ? await lstat(again.value) : undefined;
      if (recheck === undefined || recheck.ino !== stats.ino || recheck.dev !== stats.dev) {
        await handle.close();
        return again.ok
          ? err(
              domainError("IO_ERROR", "The file changed while it was opened", {
                path: path.toString(),
                reason: "changed",
              }),
            )
          : again;
      }
      return ok({ handle, ino: stats.ino, dev: stats.dev });
    } catch (error) {
      await handle.close();
      return err(fsError(error, path.toString()));
    }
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

  mkdir(path: VfsPath, options?: Confinement): Promise<Result<void, DomainError>> {
    return this.#mutations.mkdir(path, options);
  }

  write(path: VfsPath, data: ByteSource, options: WriteOptions): Promise<Result<void, DomainError>> {
    return this.#mutations.write(path, data, options);
  }

  symlink(path: VfsPath, target: VfsPath): Promise<Result<void, DomainError>> {
    return this.#mutations.symlink(path, target);
  }

  rename(
    from: VfsPath,
    to: VfsPath,
    options: { readonly overwrite: boolean } & Confinement,
  ): Promise<Result<void, DomainError>> {
    return this.#mutations.rename(from, to, options);
  }

  remove(path: VfsPath, options: { readonly recursive: boolean }): Promise<Result<void, DomainError>> {
    return this.#mutations.remove(path, options);
  }

  realRoot(): Promise<Result<Buffer, DomainError>> {
    return this.#realRootPath();
  }

  resolve(path: VfsPath): Promise<Result<Buffer, DomainError>> {
    return this.#resolve(path);
  }

  async locate(path: VfsPath): Promise<Result<Location, DomainError>> {
    const name = path.name;
    const parent = path.parent();
    if (name === undefined || parent === undefined) {
      return err(
        domainError("VALIDATION_ERROR", "A root itself cannot be changed", { path: path.toString() }),
      );
    }
    const dir = await this.#resolve(parent);
    if (!dir.ok) return dir;
    const bytes = this.#nameBytes(name, path);
    if (!bytes.ok) return bytes;
    return ok({ dir: dir.value, name: bytes.value, full: join(dir.value, bytes.value) });
  }

  async dispose(): Promise<void> {
    // Local access holds no long-lived handles.
  }

  /** Real path of the root directory, resolved on every call so a retargeted root is followed. */
  async #realRootPath(): Promise<Result<Buffer, DomainError>> {
    try {
      return ok(await realpath(this.#osRoot, { encoding: "buffer" }));
    } catch (error) {
      return err(fsError(error, this.root.toString()));
    }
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
      // Behind a link out of the root, "not found" or "denied" would tell what exists outside
      // (M1-05): find the deepest ancestor that resolves, and report OUTSIDE_ROOT when it is out.
      const outside = await this.#leadsOutside(realRoot.value, path);
      return err(
        outside
          ? domainError("OUTSIDE_ROOT", "The path leads outside its root", { path: path.toString() })
          : fsError(error, path.toString()),
      );
    }
    return isInside(real, realRoot.value)
      ? ok(real)
      : err(domainError("OUTSIDE_ROOT", "The path leads outside its root", { path: path.toString() }));
  }

  /**
   * Whether `path`, which does not resolve, goes through a link out of the root: an ancestor that
   * resolves outside, or a link (also a dangling one) whose target lies outside. Used to answer
   * `OUTSIDE_ROOT` instead of `NOT_FOUND` or `PERMISSION_DENIED`, which would tell what exists
   * outside the root (M1-05).
   */
  async #leadsOutside(realRoot: Buffer, path: VfsPath): Promise<boolean> {
    const names = path.segments.map((segment) => Buffer.from(entryNameToBytes(segment)));
    return leadsOutside(realRoot, realRoot, names, MAX_LINK_HOPS);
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
    const root = await this.#realRootPath();
    if (!root.ok) return undefined;
    const realRoot = root.value;
    try {
      const real = await realpath(osPath, { encoding: "buffer" });
      if (!isInside(real, realRoot)) return undefined;
      const segments: EntryName[] = [];
      for (const part of splitBuffer(real.subarray(realRoot.length))) {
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

function cancelled(signal: CancellationSignal | undefined): boolean {
  return signal?.aborted === true;
}

/** The root directory's own name in `stat` of a root: its id (the UI shows the label). */
function rootName(path: VfsPath): EntryName {
  const name = parseEntryName(path.rootId);
  if (!name.ok) throw new Error(`Root id '${path.rootId}' is not a valid name`); // ids are [a-z0-9-]
  return name.value;
}

async function* readChunks(
  openFile: () => Promise<FileHandle>,
  start: number,
  end: number | undefined,
): AsyncGenerator<Uint8Array> {
  const handle = await openFile();
  try {
    let position = start;
    for (;;) {
      const want = end === undefined ? READ_CHUNK : Math.min(READ_CHUNK, end - position);
      if (want <= 0) return;
      const buffer = Buffer.allocUnsafe(want);
      const { bytesRead } = await handle.read(buffer, 0, want, position);
      if (bytesRead === 0) {
        if (end === undefined) return;
        // Fewer bytes than announced: fail, so the transport aborts instead of leaving the client
        // waiting for bytes that never come (M1-01).
        throw new ByteSourceError(
          domainError("IO_ERROR", "The file shrank while it was read", { reason: "changed" }),
        );
      }
      position += bytesRead;
      yield buffer.subarray(0, bytesRead);
    }
  } finally {
    await handle.close();
  }
}

/** Links followed by {@link leadsOutside} before it gives up and answers "outside" (the safe side). */
const MAX_LINK_HOPS = 40;

/**
 * Walks `names` from `start` with `lstat` and `readlink` only, following every link (also dangling
 * ones and links inside a link's target) the way the kernel would. Answers whether the walk leaves
 * `realRoot` before it ends at something missing. Too many links count as outside.
 */
async function leadsOutside(
  realRoot: Buffer,
  start: Buffer,
  names: readonly Buffer[],
  hops: number,
): Promise<boolean> {
  let current = start;
  for (let index = 0; index < names.length; index += 1) {
    const name = names[index];
    if (name === undefined || name.length === 0 || name.equals(DOT)) continue;
    const next = name.equals(DOT_DOT)
      ? Buffer.from(dirname(current.toString("latin1")), "latin1")
      : join(current, name);
    if (!isInside(next, realRoot)) return true;
    let stats: Stats;
    try {
      stats = await lstat(next);
    } catch {
      return false; // Missing inside the root: an ordinary NOT_FOUND.
    }
    if (!stats.isSymbolicLink()) {
      current = next;
      continue;
    }
    if (hops <= 0) return true;
    const target = await readlink(next, { encoding: "buffer" }).catch(() => undefined);
    if (target === undefined) return true;
    const remaining = names.slice(index + 1);
    if (target.at(0) !== SEPARATOR[0]) {
      return leadsOutside(realRoot, current, [...splitBuffer(target), ...remaining], hops - 1);
    }
    // An absolute target: outside unless it names the root's real path or something below it.
    if (!isInside(target, realRoot)) return true;
    const below = splitBuffer(target.subarray(realRoot.length));
    return leadsOutside(realRoot, realRoot, [...below, ...remaining], hops - 1);
  }
  return false;
}

const DOT = Buffer.from(".");
const DOT_DOT = Buffer.from("..");
