import {
  type DomainError,
  domainError,
  type EntryName,
  entryNameFromBytes,
  entryNameToBytes,
  err,
  ok,
  type Result,
  VfsPath,
} from "@fdash-app/domain";
import type { FsCalls } from "./fs-calls.ts";
import { fsError } from "./fs-error.ts";
import { leadsOutside } from "./link-walk.ts";
import { isInside, joinOs, splitOs } from "./os-path.ts";
import { platformNameProblem } from "./platform-names.ts";

/**
 * Turns `VfsPath`s of one local root into real OS paths confined to the root (brief 12,
 * ADR-0004). The root's real path is resolved on every call, so a retargeted root is followed;
 * every result is checked to be inside it, so a symlink that leaves the root is never followed out.
 */
export class LocalPathResolver {
  readonly #fs: FsCalls;
  readonly #root: VfsPath;
  readonly #osRoot: string;
  readonly #platform: NodeJS.Platform;

  constructor(fs: FsCalls, root: VfsPath, osRoot: string, platform: NodeJS.Platform) {
    this.#fs = fs;
    this.#root = root;
    this.#osRoot = osRoot;
    this.#platform = platform;
  }

  /** Real path of the root directory, resolved on every call so a retargeted root is followed. */
  async realRoot(): Promise<Result<Buffer, DomainError>> {
    try {
      return ok(await this.#fs.realpath(this.#osRoot));
    } catch (error) {
      return err(fsError(error, this.#root.toString()));
    }
  }

  /** Bytes of `name`, or `INVALID_NAME` when this platform cannot store it. */
  nameBytes(name: EntryName, path: VfsPath): Result<Buffer, DomainError> {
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
  async resolve(path: VfsPath): Promise<Result<Buffer, DomainError>> {
    if (path.rootKey !== this.#root.rootKey) {
      return err(domainError("VALIDATION_ERROR", "Path belongs to another root", { path: path.toString() }));
    }
    const realRoot = await this.realRoot();
    if (!realRoot.ok) return realRoot;
    let joined = realRoot.value;
    for (const segment of path.segments) {
      const bytes = this.nameBytes(segment, path);
      if (!bytes.ok) return bytes;
      joined = joinOs(joined, bytes.value);
    }
    let real: Buffer;
    try {
      real = await this.#fs.realpath(joined);
    } catch (error) {
      // Behind a link out of the root, "not found" or "denied" would tell what exists outside
      // (M1-05): find the deepest ancestor that resolves, and report OUTSIDE_ROOT when it is out.
      const names = path.segments.map((segment) => Buffer.from(entryNameToBytes(segment)));
      const outside = await leadsOutside(this.#fs, realRoot.value, names);
      return err(outside ? outsideRoot(path) : fsError(error, path.toString()));
    }
    return isInside(real, realRoot.value) ? ok(real) : err(outsideRoot(path));
  }

  /** The `VfsPath` a symlink at `osPath` leads to, when it resolves inside the root. */
  async symlinkTarget(osPath: Buffer): Promise<VfsPath | undefined> {
    const root = await this.realRoot();
    if (!root.ok) return undefined;
    const realRoot = root.value;
    try {
      const real = await this.#fs.realpath(osPath);
      if (!isInside(real, realRoot)) return undefined;
      const segments: EntryName[] = [];
      for (const part of splitOs(real.subarray(realRoot.length))) {
        const segment = entryNameFromBytes(part);
        if (!segment.ok) return undefined;
        segments.push(segment.value);
      }
      return VfsPath.inTree(this.#root, segments);
    } catch {
      return undefined; // Broken link or loop: no target.
    }
  }
}

function outsideRoot(path: VfsPath): DomainError {
  return domainError("OUTSIDE_ROOT", "The path leads outside its root", { path: path.toString() });
}
