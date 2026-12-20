import { randomBytes } from "node:crypto";
import type { Stats } from "node:fs";
import { constants } from "node:fs";
import {
  type FileHandle,
  lstat,
  mkdir,
  open,
  readdir,
  rename,
  rmdir,
  symlink,
  unlink,
} from "node:fs/promises";
import { sep } from "node:path";
import { type ByteSource, ByteSourceError, type Confinement, type WriteOptions } from "@fdash/application";
import {
  type DomainError,
  domainError,
  entryNameToBytes,
  err,
  ok,
  type Result,
  type RootCapabilities,
  type VfsPath,
} from "@fdash/domain";
import { createError, fsError } from "./fs-error.ts";
import { joinOs, splitOs } from "./os-path.ts";

/** Where an item lives on disk: its real (resolved, checked) parent directory and its own name. */
export interface Location {
  readonly dir: Buffer;
  readonly name: Buffer;
  readonly full: Buffer;
}

/** What the mutations need from the provider; implemented by `LocalVfsProvider`. */
export interface MutationHost {
  readonly root: VfsPath;
  capabilities(): RootCapabilities;
  /** The real path of the root directory. */
  realRoot(): Promise<Result<Buffer, DomainError>>;
  /** The real path of `path` itself, following links, checked to be inside the root. */
  resolve(path: VfsPath): Promise<Result<Buffer, DomainError>>;
  /** Parent resolved and checked, final name not followed; the root itself is refused. */
  locate(path: VfsPath): Promise<Result<Location, DomainError>>;
}

const CREATE_EXCLUSIVE =
  constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | (constants.O_NOFOLLOW ?? 0);

/**
 * File changes of a local root (brief 7.5). Every change locates its target again (parent real
 * path inside the root, final component never followed) and checks the parent did not change
 * while it worked. Node has no `openat` or `renameat2`, so a swap between a check and its use, and a
 * no-clobber rename racing another writer, remain possible (ADR-0004); the job runtime re-validates
 * before every step (brief 7.5).
 */
export class LocalMutations {
  readonly #host: MutationHost;

  constructor(host: MutationHost) {
    this.#host = host;
  }

  async mkdir(path: VfsPath, options?: Confinement): Promise<Result<void, DomainError>> {
    const target = await this.#prepare(path, options, false);
    if (!target.ok) return target;
    try {
      await mkdir(target.value.full);
    } catch (error) {
      return err(createError(error, path.toString()));
    }
    return this.#unchanged(path, target.value);
  }

  async write(path: VfsPath, data: ByteSource, options: WriteOptions): Promise<Result<void, DomainError>> {
    const target = await this.#prepare(path, options, true);
    if (!target.ok) return target;
    const { dir, full } = target.value;
    const existing = await lstatOrUndefined(full);
    if (existing !== undefined && (!options.overwrite || existing.isDirectory())) {
      return err(domainError("ALREADY_EXISTS", "Already exists", { path: path.toString() }));
    }
    // Without overwrite the file is created exclusively in place; with it, the content goes to a
    // temporary sibling renamed over the target, so a failure never leaves a half-replaced file.
    const into =
      existing === undefined
        ? full
        : joinOs(dir, Buffer.from(`.fdash-tmp-${randomBytes(8).toString("hex")}`));
    const written = await this.#writeFile(path, into, data, options);
    if (!written.ok) return written;
    if (into !== full) {
      try {
        await rename(into, full);
      } catch (error) {
        await unlink(into).catch(() => undefined);
        return err(createError(error, path.toString()));
      }
    }
    return this.#unchanged(path, target.value);
  }

  async symlink(path: VfsPath, linkTarget: VfsPath): Promise<Result<void, DomainError>> {
    if (!this.#host.capabilities().supportsSymlinks) {
      return err(
        domainError("UNSUPPORTED", "This root does not support symlinks", { root: this.#host.root.rootKey }),
      );
    }
    if (linkTarget.rootKey !== this.#host.root.rootKey) {
      return err(
        domainError("OUTSIDE_ROOT", "A symlink target must be in the same root", {
          target: linkTarget.toString(),
        }),
      );
    }
    const located = await this.#prepare(path, undefined, false);
    if (!located.ok) return located;
    const realRoot = await this.#host.realRoot();
    if (!realRoot.ok) return realRoot;
    // A relative link keeps working when the root is mounted elsewhere (another container path).
    const from = splitOs(located.value.dir.subarray(realRoot.value.length));
    const to = linkTarget.segments.map((segment) => Buffer.from(entryNameToBytes(segment)));
    let common = 0;
    while (
      common < from.length &&
      common < to.length &&
      from[common]?.equals(to[common] ?? Buffer.alloc(0))
    ) {
      common += 1;
    }
    const parts = [...from.slice(common).map(() => Buffer.from("..")), ...to.slice(common)];
    const text =
      parts.length === 0
        ? Buffer.from(".")
        : Buffer.concat(parts.flatMap((part, index) => (index === 0 ? [part] : [Buffer.from(sep), part])));
    try {
      await symlink(text, located.value.full);
    } catch (error) {
      return err(createError(error, path.toString()));
    }
    return this.#unchanged(path, located.value);
  }

  async rename(
    from: VfsPath,
    to: VfsPath,
    options: { readonly overwrite: boolean } & Confinement,
  ): Promise<Result<void, DomainError>> {
    if (from.isAncestorOf(to)) {
      return err(
        domainError("CYCLE", "Cannot move a directory into itself", {
          from: from.toString(),
          to: to.toString(),
        }),
      );
    }
    const source = await this.#prepare(from, options, true);
    if (!source.ok) return source;
    const target = await this.#prepare(to, options, true);
    if (!target.ok) return target;
    return renameLocated(from, source.value, to, target.value, options.overwrite);
  }

  async remove(path: VfsPath, options: { readonly recursive: boolean }): Promise<Result<void, DomainError>> {
    const target = await this.#prepare(path, undefined, false);
    if (!target.ok) return target;
    const stats = await lstatOrUndefined(target.value.full);
    if (stats === undefined) return err(domainError("NOT_FOUND", "Not found", { path: path.toString() }));
    try {
      if (!stats.isDirectory()) {
        await unlink(target.value.full);
      } else if (options.recursive) {
        await removeTree(target.value.full);
      } else {
        await rmdir(target.value.full);
      }
    } catch (error) {
      const code = (error as { code?: unknown }).code;
      if (code === "ENOTEMPTY" || code === "EEXIST") {
        return err(
          domainError("IO_ERROR", "Directory is not empty", { path: path.toString(), reason: "notEmpty" }),
        );
      }
      return err(fsError(error, path.toString()));
    }
    return this.#unchanged(path, target.value);
  }

  /** Writable root, located target, and the confinement checked (the item itself too for `self`). */
  async #prepare(
    path: VfsPath,
    confinement: Confinement | undefined,
    self: boolean,
  ): Promise<Result<Location, DomainError>> {
    if (!this.#host.capabilities().writable) {
      return err(domainError("ROOT_READ_ONLY", "This root is read-only", { path: path.toString() }));
    }
    const located = await this.#host.locate(path);
    if (!located.ok) return located;
    if (confinement?.confineTo !== undefined) {
      const confined = await this.#confined(path, confinement.confineTo, self);
      if (!confined.ok) return confined;
    }
    return located;
  }

  /** No existing item between `confineTo` and `path` (and `path` itself for `self`) is a symlink. */
  async #confined(path: VfsPath, confineTo: VfsPath, self: boolean): Promise<Result<void, DomainError>> {
    if (!confineTo.equals(path) && !confineTo.isAncestorOf(path)) {
      return err(
        domainError("OUTSIDE_ROOT", "The item lies outside its confinement", {
          path: path.toString(),
          confineTo: confineTo.toString(),
        }),
      );
    }
    const base = await this.#host.resolve(confineTo);
    if (!base.ok) return base;
    const below = path.segments.slice(confineTo.segments.length);
    const checked = self ? below : below.slice(0, -1);
    let current = base.value;
    for (const segment of checked) {
      current = joinOs(current, Buffer.from(entryNameToBytes(segment)));
      const stats = await lstatOrUndefined(current);
      if (stats === undefined) return ok();
      if (stats.isSymbolicLink()) {
        return err(
          domainError("OUTSIDE_ROOT", "A symlink lies inside the confinement", {
            path: path.toString(),
            confineTo: confineTo.toString(),
          }),
        );
      }
    }
    return ok();
  }

  /** The parent still resolves to the directory the change was made in (M1-04, for writes). */
  async #unchanged(path: VfsPath, located: Location): Promise<Result<void, DomainError>> {
    const again = await this.#host.locate(path);
    if (!again.ok) return again;
    return again.value.dir.equals(located.dir)
      ? ok()
      : err(
          domainError("IO_ERROR", "The folder changed while it was written", {
            path: path.toString(),
            reason: "changed",
          }),
        );
  }

  async #writeFile(
    path: VfsPath,
    into: Buffer,
    data: ByteSource,
    options: WriteOptions,
  ): Promise<Result<void, DomainError>> {
    const applyMode = options.mode !== undefined && this.#host.capabilities().supportsPosixPermissions;
    let handle: FileHandle;
    try {
      handle = await open(into, CREATE_EXCLUSIVE, 0o666);
    } catch (error) {
      return err(createError(error, path.toString()));
    }
    let failure: DomainError | undefined;
    try {
      for await (const chunk of data) {
        if (options.signal?.aborted === true) {
          failure = domainError("CANCELLED", "Write cancelled", { path: path.toString() });
          break;
        }
        await writeAll(handle, chunk);
      }
      if (failure === undefined && applyMode && options.mode !== undefined)
        await handle.chmod(options.mode & 0o7777);
      if (failure === undefined && options.mtimeMs !== undefined) {
        const seconds = options.mtimeMs / 1000;
        await handle.utimes(Date.now() / 1000, seconds);
      }
    } catch (error) {
      failure = error instanceof ByteSourceError ? error.error : fsError(error, path.toString());
    }
    await handle.close().catch(() => undefined);
    if (failure !== undefined) {
      await unlink(into).catch(() => undefined);
      return err(failure);
    }
    return ok();
  }
}

/**
 * Renames one located item to another location (same root, or two roots on one device). A target
 * that exists fails unless `overwrite`, and a directory is never replaced; renaming an item onto
 * itself under another case is allowed. A move across devices answers `UNSUPPORTED`, so the job
 * runtime falls back to copy, verify, delete.
 */
export async function renameLocated(
  from: VfsPath,
  source: Location,
  to: VfsPath,
  target: Location,
  overwrite: boolean,
): Promise<Result<void, DomainError>> {
  const sourceStats = await lstatOrUndefined(source.full);
  if (sourceStats === undefined) return err(domainError("NOT_FOUND", "Not found", { path: from.toString() }));
  const existing = await lstatOrUndefined(target.full);
  const sameFile =
    existing !== undefined && existing.ino === sourceStats.ino && existing.dev === sourceStats.dev;
  if (sameFile && source.full.equals(target.full)) return ok();
  // The same file under the target name is either the source's own entry seen through a name that
  // differs in case (a case-insensitive volume) or a second hard link. A directory (which cannot
  // have hard links) or a file without other links is its own entry. Otherwise an entry with
  // exactly the target's name is a hard link, and without one the volume's own case rules decide
  // (R-B2): `a.txt` renamed to `b.txt` next to a hard link `B.txt` reaches `B.txt`. No case folding
  // of ours could match every volume, so the volume is asked: the source moves to a temporary name,
  // and a target that still exists is a hard link.
  let sameItem = false;
  if (sameFile) {
    if (sourceStats.isDirectory() || sourceStats.nlink <= 1) {
      sameItem = true;
    } else {
      const exact = await hasExactEntry(target.dir, target.name);
      if (!exact.ok) return err(fsError(exact.error, to.toString()));
      if (!exact.value) {
        try {
          if (await renameIfOwnEntry(source, target)) return ok();
        } catch (error) {
          return err(createError(error, to.toString()));
        }
      }
    }
  }
  if (existing !== undefined && !sameItem && (!overwrite || existing.isDirectory())) {
    return err(domainError("ALREADY_EXISTS", "Already exists", { path: to.toString() }));
  }
  try {
    if (sameFile && !sameItem) {
      // Two hard links of one file: rename(2) would do nothing and keep both names. Replacing the
      // target with the source leaves the file under the target name only.
      await unlink(source.full);
    } else if (sameItem) {
      // A case-only rename on a case-insensitive volume: rename(2) treats both names as one file
      // and does nothing, so the item goes through a temporary name.
      const temporary = temporaryName(source);
      await rename(source.full, temporary);
      try {
        await rename(temporary, target.full);
      } catch (error) {
        await rename(temporary, source.full).catch(() => undefined);
        throw error;
      }
    } else {
      await rename(source.full, target.full);
    }
  } catch (error) {
    if ((error as { code?: unknown }).code === "EXDEV") {
      return err(
        domainError("UNSUPPORTED", "Source and target are on different devices", {
          from: from.toString(),
          to: to.toString(),
          reason: "crossDevice",
        }),
      );
    }
    return err(createError(error, to.toString()));
  }
  return ok();
}

async function writeAll(handle: FileHandle, chunk: Uint8Array): Promise<void> {
  let offset = 0;
  while (offset < chunk.byteLength) {
    const { bytesWritten } = await handle.write(chunk, offset, chunk.byteLength - offset);
    offset += bytesWritten;
  }
}

/**
 * Whether `dir` lists an entry named exactly `name` (bytes compared, no case folding). A listing
 * that fails is an error, never a guess: a wrong answer would rename a hard link through a
 * temporary name and leave the source there.
 */
async function hasExactEntry(dir: Buffer, name: Buffer): Promise<Result<boolean, unknown>> {
  try {
    return ok((await readdir(dir, { encoding: "buffer" })).some((entry) => entry.equals(name)));
  } catch (error) {
    return err(error);
  }
}

/**
 * For a target that reaches the source's file without an entry of exactly its name: moves the
 * source to a temporary name and looks at the target again. Gone, it was the source's own entry
 * seen under another case, and the item is renamed to the target (true). Still there, it is
 * another hard link, and the source gets its name back (false). Throws on a failed rename.
 */
async function renameIfOwnEntry(source: Location, target: Location): Promise<boolean> {
  const temporary = temporaryName(source);
  await rename(source.full, temporary);
  try {
    if ((await lstatOrUndefined(target.full)) !== undefined) {
      await rename(temporary, source.full);
      return false;
    }
    await rename(temporary, target.full);
    return true;
  } catch (error) {
    await rename(temporary, source.full).catch(() => undefined);
    throw error;
  }
}

function temporaryName(source: Location): Buffer {
  return joinOs(source.dir, Buffer.from(`.fdash-tmp-${randomBytes(8).toString("hex")}`));
}

async function lstatOrUndefined(path: Buffer): Promise<Stats | undefined> {
  try {
    return await lstat(path);
  } catch {
    return undefined;
  }
}

/** Removes a directory tree without following links; names are handled as bytes. */
async function removeTree(dir: Buffer): Promise<void> {
  for (const name of await readdir(dir, { encoding: "buffer" })) {
    const child = joinOs(dir, name);
    const stats = await lstat(child);
    if (stats.isDirectory()) await removeTree(child);
    else await unlink(child);
  }
  await rmdir(dir);
}
