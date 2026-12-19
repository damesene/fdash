import type { DomainError, Result, UserId } from "@fdash/domain";
import type { TabSet } from "../settings.ts";

/**
 * Saved tab sets per user. Every method is scoped to one owner; a tab set of another user behaves
 * as if it did not exist (`NOT_FOUND`).
 */
export interface TabSetRepository {
  list(ownerId: UserId): Promise<Result<readonly TabSet[], DomainError>>;
  /** Inserts or replaces by id. `tabSet.ownerId` must equal `ownerId` (`VALIDATION_ERROR`). */
  /**
   * Stores a tab set. `baseRevision` is the revision the change was based on, `undefined` to create
   * one; a mismatch (or an existing set on create) is `CONFLICT`. Returns the stored set with its
   * new revision.
   */
  save(
    ownerId: UserId,
    tabSet: Omit<TabSet, "revision">,
    baseRevision: number | undefined,
  ): Promise<Result<TabSet, DomainError>>;
  /** Deletes a tab set when its revision is `baseRevision`; otherwise `CONFLICT`. */
  delete(ownerId: UserId, id: string, baseRevision: number): Promise<Result<void, DomainError>>;
}
