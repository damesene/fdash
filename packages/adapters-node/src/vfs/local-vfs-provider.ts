import type { BigIntStats } from "node:fs";
import type {
  ByteRange,
  ByteSource,
  CancellationSignal,
  Clock,
  Confinement,
  ListOptions,
  OpenedContent,
  ReadOptions,
  VfsProvider,
  WriteOptions,
} from "@fdash-app/application";
import {
  type DirectoryListing,
  type DomainError,
  domainError,
  type Entry,
  type EntryName,
  entryNameFromBytes,
  err,
  ok,
  parseEntryName,
  type Result,
  type RootCapabilities,
  type VfsPath,
} from "@fdash-app/domain";
import { SystemClock } from "../system/system-clock.ts";
import { type ChildCountLimits, DEFAULT_CHILD_COUNT_LIMITS, withChildCounts } from "./child-counts.ts";
import { entryFromStats } from "./entry-from-stats.ts";
import { ASYNC_FS, type FsCalls } from "./fs-calls.ts";
import { fsError } from "./fs-error.ts";
import { bornOf, identityOf, lineageOf } from "./item-identity.ts";
import { readLocalFile } from "./local-file-read.ts";
import { LocalMutations, type MutationHost } from "./local-mutations.ts";
import { LocalPathResolver } from "./local-path-resolver.ts";
import type { Location } from "./location.ts";
import { joinOs as join } from "./os-path.ts";
import { syncLocated } from "./sync-located.ts";

/** `lstat` calls in flight while listing; enough to hide latency, few enough for slow disks. */
const LIST_CONCURRENCY = 64;

export interface LocalVfsProviderOptions {
  /** The VfsPath of the root directory (a configured root). */
  readonly root: VfsPath;
  /** The root directory on this machine. Only this adapter ever sees it. */
  readonly osPath: string;
  readonly capabilities: RootCapabilities;
  readonly platform?: NodeJS.Platform;
  /** Time source for the child count budget; the system clock by default. */
  readonly clock?: Clock;
  /** Limits of counting the children of listed folders (`countDirectChildren`). */
  readonly childCounts?: ChildCountLimits;
  /** How the operating system is called; asynchronously by default. */
  readonly fs?: FsCalls;
}

/**
 * A configured root on the local filesystem (brief 5, 12).
 *
 * Paths are built as `Buffer`s from the root's real path and the names' original bytes
 * (`entryNameToBytes`), so names that are not valid UTF-8 survive; names come back from `readdir`
 * as bytes too. Every call resolves the real path through {@link LocalPathResolver} and checks it
 * is inside the root's real path (`OUTSIDE_ROOT` otherwise), so a symlink that leaves the root,
 * also one swapped in on disk later, is never followed out. Node has no `openat`, so a swap between
 * check and use remains possible; reads re-check the opened file (ADR-0004, {@link readLocalFile}).
 *
 * Changes go through {@link LocalMutations}, which uses `locate`, `resolve` and `realRoot` (adapter
 * internals, not part of the port; `LocalRootRegistry` uses them for moves between roots).
 */
export class LocalVfsProvider implements VfsProvider, MutationHost {
  readonly root: VfsPath;
  /** Adapter internal, like `locate`. */
  readonly fs: FsCalls;
  readonly #paths: LocalPathResolver;
  readonly #capabilities: RootCapabilities;
  readonly #mutations: LocalMutations;
  readonly #clock: Clock;
  readonly #childCountLimits: ChildCountLimits;

  constructor(options: LocalVfsProviderOptions) {
    this.root = options.root;
    this.fs = options.fs ?? ASYNC_FS;
    const platform = options.platform ?? process.platform;
    this.#paths = new LocalPathResolver(this.fs, options.root, options.osPath, platform);
    this.#capabilities = options.capabilities;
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
    const resolved = await this.#paths.resolve(dir);
    if (!resolved.ok) return resolved;
    const realDir = resolved.value;
    let names: Buffer[];
    try {
      names = await this.fs.readdir(realDir);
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
    const counted =
      options?.childCounts === false
        ? entries
        : await withChildCounts(entries, realDir, {
            clock: this.#clock,
            limits: this.#childCountLimits,
            signal: options?.signal,
          });
    if (cancelled(options?.signal)) {
      return err(domainError("CANCELLED", "Listing cancelled", { path: dir.toString() }));
    }
    // The directory may have been swapped for a link out of the root while it was read (M1-04).
    const again = await this.#paths.resolve(dir);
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

  async stat(path: VfsPath): Promise<Result<Entry, DomainError>> {
    const name = path.name;
    if (name === undefined) {
      const real = await this.#paths.resolve(path);
      if (!real.ok) return real;
      try {
        const stats = await this.fs.lstat(real.value);
        return ok(withIdentity(this.#toEntry(path, rootName(path), stats, undefined), stats));
      } catch (error) {
        return err(fsError(error, path.toString()));
      }
    }
    const parent = path.parent();
    if (parent === undefined) return err(domainError("NOT_FOUND", "No parent", { path: path.toString() }));
    const realParent = await this.#paths.resolve(parent);
    if (!realParent.ok) return realParent;
    const bytes = this.#paths.nameBytes(name, path);
    if (!bytes.ok) return bytes;
    const entry = await this.#exactEntry(path, name, join(realParent.value, bytes.value));
    const again = await this.#paths.resolve(parent);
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

  async folderLineage(dir: VfsPath): Promise<Result<readonly string[], DomainError>> {
    const real = await this.#paths.resolve(dir);
    return real.ok ? ok(await lineageOf(this.fs, real.value)) : real;
  }

  read(path: VfsPath, range?: ByteRange, options?: ReadOptions): Promise<Result<OpenedContent, DomainError>> {
    const posix = this.#capabilities.supportsPosixPermissions;
    return readLocalFile(this.fs, this.#paths, path, { range, now: options?.now === true, posix });
  }

  async freeSpace(): Promise<Result<number | undefined, DomainError>> {
    const real = await this.#paths.realRoot();
    if (!real.ok) return real;
    try {
      const stats = await this.fs.statfs(real.value);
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

  async sync(paths: readonly VfsPath[]): Promise<Result<void, DomainError>> {
    const items: { path: VfsPath; at: Location }[] = [];
    for (const path of paths) {
      const at = await this.locate(path);
      if (!at.ok) return at;
      items.push({ path, at: at.value });
    }
    return syncLocated(this.fs, items);
  }

  remove(path: VfsPath, options: { readonly recursive: boolean }): Promise<Result<void, DomainError>> {
    return this.#mutations.remove(path, options);
  }

  realRoot(): Promise<Result<Buffer, DomainError>> {
    return this.#paths.realRoot();
  }

  resolve(path: VfsPath): Promise<Result<Buffer, DomainError>> {
    return this.#paths.resolve(path);
  }

  async locate(path: VfsPath): Promise<Result<Location, DomainError>> {
    const name = path.name;
    const parent = path.parent();
    if (name === undefined || parent === undefined) {
      return err(
        domainError("VALIDATION_ERROR", "A root itself cannot be changed", { path: path.toString() }),
      );
    }
    const dir = await this.#paths.resolve(parent);
    if (!dir.ok) return dir;
    const bytes = this.#paths.nameBytes(name, path);
    if (!bytes.ok) return bytes;
    return ok({ dir: dir.value, name: bytes.value, full: join(dir.value, bytes.value) });
  }

  locateBeside(path: VfsPath, name: EntryName, located: Location): Result<Location, DomainError> {
    const bytes = this.#paths.nameBytes(name, path);
    if (!bytes.ok) return bytes;
    return ok({ dir: located.dir, name: bytes.value, full: join(located.dir, bytes.value) });
  }

  async dispose(): Promise<void> {
    // Local access holds no long-lived handles.
  }

  /** `lstat` of one item whose parent is already checked; a symlink gets its target when inside. */
  async #entry(path: VfsPath, name: EntryName, osPath: Buffer): Promise<Result<Entry, DomainError>> {
    let stats: BigIntStats;
    try {
      stats = await this.fs.lstat(osPath);
    } catch (error) {
      return err(fsError(error, path.toString()));
    }
    return ok(this.#toEntry(path, name, stats, await this.#linkOf(osPath, stats)));
  }

  /** {@link #entry} with the item's identity and creation time. */
  async #exactEntry(path: VfsPath, name: EntryName, osPath: Buffer): Promise<Result<Entry, DomainError>> {
    try {
      const stats = await this.fs.lstat(osPath);
      return ok(withIdentity(this.#toEntry(path, name, stats, await this.#linkOf(osPath, stats)), stats));
    } catch (error) {
      return err(fsError(error, path.toString()));
    }
  }

  async #linkOf(
    osPath: Buffer,
    stats: BigIntStats,
  ): Promise<{ readonly target: VfsPath | undefined } | undefined> {
    return stats.isSymbolicLink() ? { target: await this.#paths.symlinkTarget(osPath) } : undefined;
  }

  #toEntry(
    path: VfsPath,
    name: EntryName,
    stats: BigIntStats,
    symlink: { readonly target: VfsPath | undefined } | undefined,
  ): Entry {
    return entryFromStats(path, name, stats, symlink, this.#capabilities.supportsPosixPermissions);
  }
}

function withIdentity(entry: Entry, stats: BigIntStats): Entry {
  const identity = identityOf(stats);
  const born = bornOf(stats);
  return {
    ...entry,
    ...(identity === undefined ? {} : { identity }),
    ...(born === undefined ? {} : { born }),
  };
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
