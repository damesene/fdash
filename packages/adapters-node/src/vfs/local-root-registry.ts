import { randomBytes } from "node:crypto";
import { chmod, lstat, mkdir, readdir, realpath, rm, stat, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { RootRegistry, VfsProvider } from "@fdash-app/application";
import type { RootConfig, WorkerRoot } from "@fdash-app/contracts";
import {
  type DomainError,
  domainError,
  err,
  ok,
  parseRootId,
  type Result,
  type Root,
  type RootCapabilities,
  type RootId,
  VfsPath,
} from "@fdash-app/domain";
import { equalButForCase, type LocatedItem, relateEntries } from "./entry-relation.ts";
import { ASYNC_FS, type FsCalls } from "./fs-calls.ts";
import { fsError } from "./fs-error.ts";
import { LocalVfsProvider } from "./local-vfs-provider.ts";
import { lstatOrUndefined } from "./lstat-or-undefined.ts";
import { defaultNameRules, type ProbedNameRules, probeNameRules } from "./probe-name-rules.ts";
import { renameLocated } from "./rename-located.ts";

/** Capabilities found on disk at startup; anything missing keeps the platform default. */
export type ProbedCapabilities = Partial<
  Pick<RootCapabilities, "caseSensitive" | "supportsSymlinks" | "supportsPosixPermissions">
> & { readonly nameRules?: ProbedNameRules | undefined };

/**
 * Roots from `fdash.yaml` on the local filesystem. Capabilities beyond `writable` are platform
 * defaults refined by probes at startup ({@link LocalRootRegistry.open}): a Linux server may serve
 * a case-insensitive volume (SMB, an APFS or NTFS disk) or one without symlinks or POSIX modes (FAT,
 * many SMB shares), and plan validation and the job runtime depend on it. Writable roots are probed
 * in a temporary folder that is removed again; read-only roots only by looking.
 *
 * Each root is served by a {@link LocalVfsProvider}, created on first use.
 */
export class LocalRootRegistry implements RootRegistry {
  readonly #roots: readonly Root[];
  readonly #providers = new Map<RootId, LocalVfsProvider>();
  readonly #osPaths = new Map<RootId, string>();
  readonly #platform: NodeJS.Platform;
  readonly #fsFor: (rootId: string) => FsCalls;

  /** Builds the registry with capabilities probed on disk. */
  static async open(
    roots: readonly RootConfig[],
    platform: NodeJS.Platform = process.platform,
  ): Promise<LocalRootRegistry> {
    const probed = new Map<string, ProbedCapabilities>();
    for (const root of roots) {
      probed.set(
        root.id,
        root.writable ? await probeWritableRoot(root.path) : await probeReadOnlyRoot(root.path),
      );
    }
    return new LocalRootRegistry(roots, platform, probed);
  }

  /** `fsFor` makes the calls of one root to the operating system (`FsCalls`). */
  constructor(
    roots: readonly RootConfig[],
    platform: NodeJS.Platform = process.platform,
    probed: ReadonlyMap<string, ProbedCapabilities> = new Map(),
    fsFor: (rootId: string) => FsCalls = () => ASYNC_FS,
  ) {
    const posix = platform !== "win32";
    this.#platform = platform;
    this.#fsFor = fsFor;
    this.#roots = roots.map((root) => {
      const id = parseRootId(root.id);
      if (!id.ok) {
        // The config schema already enforces the pattern; reaching this is a programmer error.
        throw new Error(`Invalid root id '${root.id}' passed past config validation`);
      }
      this.#osPaths.set(id.value, root.path);
      return {
        path: VfsPath.root(id.value),
        label: root.label ?? root.id,
        capabilities: {
          writable: root.writable,
          caseSensitive:
            probed.get(root.id)?.caseSensitive ?? (platform !== "win32" && platform !== "darwin"),
          supportsSymlinks: probed.get(root.id)?.supportsSymlinks ?? posix,
          supportsPosixPermissions: probed.get(root.id)?.supportsPosixPermissions ?? posix,
          nameRules: {
            ...defaultNameRules(platform),
            ...probed.get(root.id)?.nameRules,
            // A declaration sets only the character rules; UTF-8 and length stay as probed.
            ...(root.windowsNames === true ? { charset: "windows" as const } : {}),
          },
        },
      };
    });
  }

  list(): readonly Root[] {
    return this.#roots;
  }

  provider(id: RootId): Result<VfsProvider, DomainError> {
    const existing = this.#providers.get(id);
    if (existing !== undefined) return ok(existing);
    const root = this.#roots.find((candidate) => candidate.path.rootId === id);
    const osPath = this.#osPaths.get(id);
    if (root === undefined || osPath === undefined) {
      return err(domainError("NOT_FOUND", `Unknown root '${id}'`, { rootId: id }));
    }
    const provider = new LocalVfsProvider({
      root: root.path,
      osPath,
      capabilities: root.capabilities,
      platform: this.#platform,
      fs: this.#fsFor(id),
    });
    this.#providers.set(id, provider);
    return ok(provider);
  }

  /** How a job worker reaches a root: its OS path and the probed capabilities (server side only). */
  describeForWorker(rootId: string): WorkerRoot | undefined {
    const root = this.#roots.find((candidate) => candidate.path.rootId === rootId);
    const osPath = this.#osPaths.get(rootId as RootId);
    if (root === undefined || osPath === undefined) return undefined;
    return { id: root.path.rootId, capabilities: root.capabilities, provider: { type: "local", osPath } };
  }

  /** True when both configured roots live on one device, so a move between them is a rename. */
  async sameDevice(a: VfsPath, b: VfsPath): Promise<boolean> {
    if (a.mount !== undefined || b.mount !== undefined) return false;
    const first = this.#osPaths.get(a.rootId);
    const second = this.#osPaths.get(b.rootId);
    const fs = this.#local(a.rootId)?.fs;
    if (first === undefined || second === undefined || fs === undefined) return false;
    try {
      const [x, y] = await Promise.all([fs.stat(first), fs.stat(second)]);
      return x.dev === y.dev;
    } catch {
      return false;
    }
  }

  async sameEntry(a: VfsPath, b: VfsPath): Promise<Result<boolean, DomainError>> {
    const items: LocatedItem[] = [];
    let fs = ASYNC_FS;
    for (const path of [a, b]) {
      const provider = path.mount === undefined ? this.#local(path.rootId) : undefined;
      if (provider === undefined) return ok(false);
      fs = provider.fs;
      const at = await provider.locate(path);
      if (!at.ok) return at;
      const stats = await lstatOrUndefined(provider.fs, at.value.full);
      if (stats === undefined) return err(domainError("NOT_FOUND", "Not found", { path: path.toString() }));
      items.push({ at: at.value, stats });
    }
    const [first, second] = items;
    if (first === undefined || second === undefined) return ok(false);
    const relation = await relateEntries(fs, first, second);
    if (!relation.ok) return err(fsError(relation.error, b.toString()));
    // Two links of one file in one folder, and no entry named exactly like the second: names that
    // differ only in case are then one entry on a volume that ignores case.
    if (relation.value === "unclear") return ok(equalButForCase(first.at.name, second.at.name));
    return ok(relation.value === "sameEntry" || relation.value === "ownUnderOtherCase");
  }

  async renameAcrossRoots(
    from: VfsPath,
    to: VfsPath,
    options: { readonly overwrite: boolean },
  ): Promise<Result<void, DomainError>> {
    const unsupported = err(
      domainError("UNSUPPORTED", "These roots cannot be moved between with a rename", {
        from: from.toString(),
        to: to.toString(),
      }),
    );
    if (!(await this.sameDevice(from, to))) return unsupported;
    const source = this.#local(from.rootId);
    const target = this.#local(to.rootId);
    if (source === undefined || target === undefined) return unsupported;
    for (const [provider, path] of [
      [source, from],
      [target, to],
    ] as const) {
      if (!provider.capabilities().writable) {
        return err(domainError("ROOT_READ_ONLY", "This root is read-only", { path: path.toString() }));
      }
    }
    if (from.isAncestorOf(to)) {
      return err(
        domainError("CYCLE", "Cannot move a directory into itself", {
          from: from.toString(),
          to: to.toString(),
        }),
      );
    }
    const located = await source.locate(from);
    if (!located.ok) return located;
    const destination = await target.locate(to);
    if (!destination.ok) return destination;
    return renameLocated(source.fs, from, located.value, to, destination.value, options.overwrite);
  }

  #local(id: RootId): LocalVfsProvider | undefined {
    const provider = this.provider(id);
    return provider.ok && provider.value instanceof LocalVfsProvider ? provider.value : undefined;
  }

  async dispose(): Promise<void> {
    await Promise.all([...this.#providers.values()].map((provider) => provider.dispose()));
    this.#providers.clear();
  }
}

/** Case sensitivity of a read-only root, found by looking only. */
async function probeReadOnlyRoot(osPath: string): Promise<ProbedCapabilities> {
  const caseSensitive = await probeCaseSensitivity(osPath);
  return caseSensitive === undefined ? {} : { caseSensitive };
}

/**
 * Probes a writable root in a temporary folder `.fdash-probe-<random>` inside it: a file under two
 * spellings (case sensitivity), a symlink, a mode change that must read back, and names a
 * Windows-like file system refuses (G45). The folder is removed again; a root that cannot be
 * probed keeps the platform defaults.
 */
export async function probeWritableRoot(osPath: string): Promise<ProbedCapabilities> {
  let dir: string;
  try {
    dir = join(await realpath(osPath), `.fdash-probe-${randomBytes(6).toString("hex")}`);
    await mkdir(dir);
  } catch {
    return probeReadOnlyRoot(osPath);
  }
  const result: { -readonly [K in keyof ProbedCapabilities]: ProbedCapabilities[K] } = {};
  try {
    const file = join(dir, "probe-a");
    await writeFile(file, "");
    try {
      const original = await lstat(file, { bigint: true });
      const other = await lstat(join(dir, "PROBE-A"), { bigint: true }).catch(() => undefined);
      result.caseSensitive = !(
        other !== undefined &&
        other.ino === original.ino &&
        other.dev === original.dev
      );
    } catch {
      // Keep the default.
    }
    try {
      await symlink("probe-a", join(dir, "probe-link"));
      result.supportsSymlinks = (await lstat(join(dir, "probe-link"))).isSymbolicLink();
    } catch {
      result.supportsSymlinks = false;
    }
    try {
      await chmod(file, 0o640);
      const first = (await stat(file)).mode & 0o777;
      await chmod(file, 0o604);
      const second = (await stat(file)).mode & 0o777;
      result.supportsPosixPermissions = first === 0o640 && second === 0o604;
    } catch {
      result.supportsPosixPermissions = false;
    }
    result.nameRules = await probeNameRules(dir);
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 3 }).catch(() => undefined);
  }
  return result;
}

/**
 * Whether the filesystem of the root distinguishes case. Looks up an entry inside the root (so the
 * root's own filesystem answers, not the one it is mounted on, M1-02) under its name with the case
 * of its letters swapped: the same file means case-insensitive, not found means case-sensitive.
 * `undefined` when no entry has letters or the root cannot be read; the caller then keeps the
 * platform default. A probe file is never created, so read-only roots work alike.
 */
export async function probeCaseSensitivity(osPath: string): Promise<boolean | undefined> {
  try {
    const real = await realpath(osPath);
    // Names that are not valid UTF-8 cannot be looked up through strings; they are skipped.
    const names = (await readdir(real, { encoding: "buffer" }))
      .filter((raw) => Buffer.from(raw.toString("utf8")).equals(raw))
      .map((raw) => raw.toString("utf8"));
    for (const name of names.slice(0, 1000)) {
      const swapped = swapCase(name);
      // Only simple one-to-one case pairs decide (`ß` becomes `SS`, which proves nothing).
      if (swapped === name || swapped.length !== name.length || swapCase(swapped) !== name) continue;
      if (names.includes(swapped)) continue;
      const original = await lstat(join(real, name), { bigint: true });
      try {
        const other = await lstat(join(real, swapped), { bigint: true });
        return !(other.ino === original.ino && other.dev === original.dev);
      } catch (error) {
        if ((error as { code?: unknown }).code === "ENOENT") return true;
      }
    }
    return undefined;
  } catch {
    return undefined;
  }
}

function swapCase(text: string): string {
  return [...text].map((c) => (c === c.toLowerCase() ? c.toUpperCase() : c.toLowerCase())).join("");
}
