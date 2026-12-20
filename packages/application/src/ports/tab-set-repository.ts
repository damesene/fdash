import type { DomainError, Result, UserId } from "@fdash/domain";
import type { TabSet } from "../settings.ts";

/**
 * Saved tab sets per user, each with its own revision (ADR-0019). Every method is scoped to one
 * owner; a tab set of another user behaves as if it did not exist (`NOT_FOUND`).
 *
 * Promises: changes are stored atomically (`IO_ERROR` when that fails); stored data is validated
 * when read (an invalid file is an `IO_ERROR` naming the file, never silently replaced).
 */
export interface TabSetRepository {
  list(ownerId: UserId): Promise<Result<readonly TabSet[], DomainError>>;
  /**
   * Stores a tab set; `tabSet.ownerId` must equal `ownerId` (`VALIDATION_ERROR`). `baseRevision` is
   * the revision the change was based on, `undefined` to create one; a mismatch (or an existing set
   * on create) is `CONFLICT`, a missing set on replace is `NOT_FOUND`. Returns the stored set with
   * its new revision, which is higher than any revision this user's sets had before, so a set
   * deleted and created again never repeats one (a stale client cannot overwrite the new set). A
   * store may cap the sets per user: a create past the cap is `VALIDATION_ERROR` with
   * `details.limit`.
   */
  save(
    ownerId: UserId,
    tabSet: Omit<TabSet, "revision">,
    baseRevision: number | undefined,
  ): Promise<Result<TabSet, DomainError>>;
  /** Deletes a tab set when its revision is `baseRevision`; otherwise `CONFLICT` (`NOT_FOUND` if missing). */
  delete(ownerId: UserId, id: string, baseRevision: number): Promise<Result<void, DomainError>>;
}
