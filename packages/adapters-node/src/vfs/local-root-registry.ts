import type { RootRegistry, VfsProvider } from "@fdash/application";
import type { RootConfig } from "@fdash/contracts";
import {
  type DomainError,
  domainError,
  err,
  parseConfiguredRootId,
  type Result,
  type Root,
  type RootId,
  type VfsPath,
} from "@fdash/domain";

/**
 * Roots from `fdash.yaml` on the local filesystem. Capabilities beyond `writable` are platform
 * defaults until M1 probes each root (case sensitivity, symlinks, permissions).
 *
 * M0 scope: `provider()` reports `UNSUPPORTED`; `LocalVfsProvider` arrives in M1.
 */
export class LocalRootRegistry implements RootRegistry {
  readonly #roots: readonly Root[];

  constructor(roots: readonly RootConfig[], platform: NodeJS.Platform = process.platform) {
    const posix = platform !== "win32";
    this.#roots = roots.map((root) => {
      const id = parseConfiguredRootId(root.id);
      if (!id.ok) {
        // The config schema already enforces the pattern; reaching this is a programmer error.
        throw new Error(`Invalid root id '${root.id}' passed past config validation`);
      }
      return {
        id: id.value,
        label: root.label ?? root.id,
        capabilities: {
          writable: root.writable,
          caseSensitive: platform !== "win32" && platform !== "darwin",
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
    if (!this.#roots.some((root) => root.id === id)) {
      return err(domainError("NOT_FOUND", `Unknown root '${id}'`, { rootId: id }));
    }
    return err(domainError("UNSUPPORTED", "File access arrives in milestone M1", { rootId: id }));
  }

  async sameDevice(_a: VfsPath, _b: VfsPath): Promise<boolean> {
    // M1 compares device ids of the root directories; until then nothing is moved.
    return false;
  }

  async renameAcrossRoots(from: VfsPath, to: VfsPath): Promise<Result<void, DomainError>> {
    return err(
      domainError("UNSUPPORTED", "File access arrives in milestone M1", {
        from: from.toString(),
        to: to.toString(),
      }),
    );
  }

  async dispose(): Promise<void> {
    // No providers are open before M1.
  }
}
