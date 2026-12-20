import { lstat, readdir, realpath, stat } from "node:fs/promises";
import { join } from "node:path";
import type { RootRegistry, VfsProvider } from "@fdash/application";
import type { RootConfig } from "@fdash/contracts";
import {
  type DomainError,
  domainError,
  err,
  ok,
  parseRootId,
  type Result,
  type Root,
  type RootId,
  VfsPath,
} from "@fdash/domain";
import { LocalVfsProvider } from "./local-vfs-provider.ts";

/**
 * Roots from `fdash.yaml` on the local filesystem. Capabilities beyond `writable` are platform
 * defaults; {@link LocalRootRegistry.open} probes each root's case sensitivity at startup, because a
 * Linux server may serve a case-insensitive volume (SMB, an APFS or NTFS disk) and plan validation
 * depends on it.
 *
 * Each root is served by a {@link LocalVfsProvider}, created on first use.
 */
export class LocalRootRegistry implements RootRegistry {
  readonly #roots: readonly Root[];
  readonly #providers = new Map<RootId, LocalVfsProvider>();
  readonly #osPaths = new Map<RootId, string>();
  readonly #platform: NodeJS.Platform;

  /** Builds the registry with case sensitivity probed on disk where the root's name allows it. */
  static async open(
    roots: readonly RootConfig[],
    platform: NodeJS.Platform = process.platform,
  ): Promise<LocalRootRegistry> {
    const probed = new Map<string, boolean>();
    for (const root of roots) {
      const sensitive = await probeCaseSensitivity(root.path);
      if (sensitive !== undefined) probed.set(root.id, sensitive);
    }
    return new LocalRootRegistry(roots, platform, probed);
  }

  constructor(
    roots: readonly RootConfig[],
    platform: NodeJS.Platform = process.platform,
    caseSensitivity: ReadonlyMap<string, boolean> = new Map(),
  ) {
    const posix = platform !== "win32";
    this.#platform = platform;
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
          caseSensitive: caseSensitivity.get(root.id) ?? (platform !== "win32" && platform !== "darwin"),
          supportsSymlinks: posix,
          supportsPosixPermissions: posix,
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
    });
    this.#providers.set(id, provider);
    return ok(provider);
  }

  /** True when both configured roots live on one device, so a move between them is a rename. */
  async sameDevice(a: VfsPath, b: VfsPath): Promise<boolean> {
    if (a.mount !== undefined || b.mount !== undefined) return false;
    const first = this.#osPaths.get(a.rootId);
    const second = this.#osPaths.get(b.rootId);
    if (first === undefined || second === undefined) return false;
    try {
      const [x, y] = await Promise.all([stat(first), stat(second)]);
      return x.dev === y.dev;
    } catch {
      return false;
    }
  }

  async renameAcrossRoots(from: VfsPath, to: VfsPath): Promise<Result<void, DomainError>> {
    return err(
      domainError("UNSUPPORTED", "Moves between roots arrive with background jobs (M3)", {
        from: from.toString(),
        to: to.toString(),
      }),
    );
  }

  async dispose(): Promise<void> {
    await Promise.all([...this.#providers.values()].map((provider) => provider.dispose()));
    this.#providers.clear();
  }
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
      const original = await lstat(join(real, name));
      try {
        const other = await lstat(join(real, swapped));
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
