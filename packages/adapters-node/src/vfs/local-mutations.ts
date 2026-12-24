import type { ByteSource, Confinement, WriteOptions } from "@fdash-app/application";
import {
  type DomainError,
  domainError,
  type EntryName,
  entryNameToBytes,
  err,
  ok,
  type Result,
  type RootCapabilities,
  type VfsPath,
} from "@fdash-app/domain";
import type { FsCalls } from "./fs-calls.ts";
import { createError, fsError } from "./fs-error.ts";
import type { Location } from "./location.ts";
import { lstatOrUndefined } from "./lstat-or-undefined.ts";
import { joinOs, relativeOs, splitOs, temporarySibling } from "./os-path.ts";
import { renameLocated } from "./rename-located.ts";
import { writeNewFile } from "./write-new-file.ts";

/** What the mutations need from the provider; implemented by `LocalVfsProvider`. */
export interface MutationHost {
  readonly fs: FsCalls;
  readonly root: VfsPath;
  capabilities(): RootCapabilities;
  /** The real path of the root directory. */
  realRoot(): Promise<Result<Buffer, DomainError>>;
  /** The real path of `path` itself, following links, checked to be inside the root. */
  resolve(path: VfsPath): Promise<Result<Buffer, DomainError>>;
  /** Parent resolved and checked, final name not followed; the root itself is refused. */
  locate(path: VfsPath): Promise<Result<Location, DomainError>>;
  /** `path`, named `name`, in the folder of an item located just now. */
  locateBeside(path: VfsPath, name: EntryName, located: Location): Result<Location, DomainError>;
}

/**
 * File changes of a local root (brief 7.5). Every change locates its target again (parent real
 * path inside the root, final component never followed) and checks the parent did not change
 * while it worked. Node has no `openat` or `renameat2`, so a swap between a check and its use, and a
 * no-clobber rename racing another writer, remain possible (ADR-0004); the job runtime re-validates
 * before every step (brief 7.5).
 */
export class LocalMutations {
  readonly #host: MutationHost;
  readonly #fs: FsCalls;

  constructor(host: MutationHost) {
    this.#host = host;
    this.#fs = host.fs;
  }

  async mkdir(path: VfsPath, options?: Confinement): Promise<Result<void, DomainError>> {
    const target = await this.#prepare(path, options, false);
    if (!target.ok) return target;
    try {
      await this.#fs.mkdir(target.value.full);
    } catch (error) {
      return err(createError(error, path.toString()));
    }
    return this.#unchanged(path, target.value);
  }

  async write(path: VfsPath, data: ByteSource, options: WriteOptions): Promise<Result<void, DomainError>> {
    const target = await this.#prepare(path, options, true);
    if (!target.ok) return target;
    const { dir, full } = target.value;
    // Without overwrite nothing is looked up first: the exclusive create below refuses what exists.
    const existing = options.overwrite ? await lstatOrUndefined(this.#fs, full) : undefined;
    if (existing?.isDirectory() === true) {
      return err(domainError("ALREADY_EXISTS", "Already exists", { path: path.toString() }));
    }
    // Without overwrite the file is created exclusively in place; with it, the content goes to a
    // temporary sibling renamed over the target, so a failure never leaves a half-replaced file.
    const into = existing === undefined ? full : temporarySibling(dir);
    const applyMode = options.mode !== undefined && this.#host.capabilities().supportsPosixPermissions;
    const written = await writeNewFile(this.#fs, path, into, data, options, applyMode);
    if (!written.ok) return written;
    if (into !== full) {
      try {
        await this.#fs.rename(into, full);
      } catch (error) {
        await this.#fs.unlink(into).catch(() => undefined);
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
    const text = relativeOs(from, to);
    try {
      await this.#fs.symlink(text, located.value.full);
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
    const target = await this.#prepareTarget(from, source.value, to, options);
    if (!target.ok) return target;
    return renameLocated(this.#fs, from, source.value, to, target.value, options.overwrite);
  }

  async remove(path: VfsPath, options: { readonly recursive: boolean }): Promise<Result<void, DomainError>> {
    const target = await this.#prepare(path, undefined, false);
    if (!target.ok) return target;
    const stats = await lstatOrUndefined(this.#fs, target.value.full);
    if (stats === undefined) return err(domainError("NOT_FOUND", "Not found", { path: path.toString() }));
    try {
      if (!stats.isDirectory()) {
        await this.#fs.unlink(target.value.full);
      } else if (options.recursive) {
        await removeTree(this.#fs, target.value.full);
      } else {
        await this.#fs.rmdir(target.value.full);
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

  /** Where a rename puts its item: a target in the source's own folder is not located again. */
  async #prepareTarget(
    from: VfsPath,
    source: Location,
    to: VfsPath,
    confinement: Confinement,
  ): Promise<Result<Location, DomainError>> {
    const folder = to.parent();
    const beside = folder !== undefined && from.parent()?.equals(folder) === true;
    return beside && to.name !== undefined && confinement.confineTo === undefined
      ? this.#host.locateBeside(to, to.name, source)
      : this.#prepare(to, confinement, true);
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
      const stats = await lstatOrUndefined(this.#fs, current);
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
}

/** Removes a directory tree without following links; names are handled as bytes. */
async function removeTree(fs: FsCalls, dir: Buffer): Promise<void> {
  for (const name of await fs.readdir(dir)) {
    const child = joinOs(dir, name);
    const stats = await fs.lstat(child);
    if (stats.isDirectory()) await removeTree(fs, child);
    else await fs.unlink(child);
  }
  await fs.rmdir(dir);
}
