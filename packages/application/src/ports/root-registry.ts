import type { DomainError, Result, Root, RootId, VfsPath } from "@fdash-app/domain";
import type { Confinement, VfsProvider } from "./vfs-provider.ts";

/**
 * The configured roots. The set is fixed for the lifetime of the process (roots come from
 * `fdash.yaml`), so `list` and `provider` are synchronous.
 */
export interface RootRegistry {
  /** Roots in configuration order. */
  list(): readonly Root[];

  /** The provider of a root, or `NOT_FOUND` for an unknown id. */
  provider(id: RootId): Result<VfsProvider, DomainError>;

  /**
   * True when moving from `a` to `b` can be a single rename (brief 7.5 "same device means a single
   * rename"), also when they are in different roots on the same filesystem. Always true within one
   * root of a local provider; false when the registry cannot tell.
   */
  sameDevice(a: VfsPath, b: VfsPath): Promise<boolean>;

  /**
   * Moves an item from one root to another with a single rename. Only valid when `sameDevice` is
   * true; otherwise fails with `UNSUPPORTED` and the job runtime falls back to copy, verify, delete.
   * Same error contract as `VfsProvider.rename`.
   */
  renameAcrossRoots(
    from: VfsPath,
    to: VfsPath,
    options: { readonly overwrite: boolean } & Confinement,
  ): Promise<Result<void, DomainError>>;

  /** Disposes every provider. Called once at shutdown. */
  dispose(): Promise<void>;
}
