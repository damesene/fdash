import type { DomainError, Result, Root, RootId } from "@fdash/domain";
import type { VfsProvider } from "./vfs-provider.ts";

/**
 * The configured roots. The set is fixed for the lifetime of the process (roots come from
 * `fdash.yaml`), so both methods are synchronous.
 */
export interface RootRegistry {
  /** Roots in configuration order. */
  list(): readonly Root[];

  /** The provider of a root, or `NOT_FOUND` for an unknown id. */
  provider(id: RootId): Result<VfsProvider, DomainError>;
}
