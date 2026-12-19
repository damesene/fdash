import type { DomainError, Result, UserId } from "@fdash/domain";
import type { TabSet } from "../settings.ts";

/**
 * Saved tab sets per user. Every method is scoped to one owner; a tab set of another user behaves
 * as if it did not exist (`NOT_FOUND`).
 */
export interface TabSetRepository {
  list(ownerId: UserId): Promise<Result<readonly TabSet[], DomainError>>;
  /** Inserts or replaces by id. `tabSet.ownerId` must equal `ownerId` (`VALIDATION_ERROR`). */
  save(ownerId: UserId, tabSet: TabSet): Promise<Result<void, DomainError>>;
  delete(ownerId: UserId, id: string): Promise<Result<void, DomainError>>;
}
