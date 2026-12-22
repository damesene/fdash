import type { DomainError, Result, UserId } from "@fdash-app/domain";
import type { Revisioned } from "../settings.ts";

/** How a feature's per-user data is kept (ADR-0032): one value, or items by id. */
export type UserDataShape = "document" | "collection";

/** What the core knows of a declared key; the values themselves are opaque JSON here. */
export interface UserDataKey {
  readonly key: string;
  readonly shape: UserDataShape;
  /** Collections only: most items a user keeps. */
  readonly maxItems?: number;
}

/** One item of a collection, with its own revision (ADR-0019). */
export interface UserDataItem {
  readonly id: string;
  readonly revision: number;
  /** Milliseconds since the Unix epoch. */
  readonly updatedAt: number;
  readonly value: unknown;
}

/**
 * The generic per-user data store of features (ADR-0032): for each user and declared key one
 * document or one collection. Values are JSON, already validated against the key's declaration at
 * the boundary; the store validates them again when it reads them from disk.
 *
 * Promises: changes of one user and key run one after another and are stored atomically (`IO_ERROR`
 * when that fails); a key the store does not know is `NOT_FOUND`. A document of a user who never
 * stored one is the key's empty value at revision 0. An item's revision is higher than any revision
 * of that user's key before, so an item deleted and created again never repeats one. A create past
 * `maxItems` is `VALIDATION_ERROR` with `details.limit`.
 */
export interface UserDataStore {
  getDocument(userId: UserId, key: string): Promise<Result<Revisioned<unknown>, DomainError>>;
  /** Replaces the document when the stored revision is `baseRevision`; otherwise `CONFLICT`. */
  replaceDocument(
    userId: UserId,
    key: string,
    value: unknown,
    baseRevision: number,
  ): Promise<Result<Revisioned<unknown>, DomainError>>;
  /** Every item, in the order they were created. */
  listItems(userId: UserId, key: string): Promise<Result<readonly UserDataItem[], DomainError>>;
  /**
   * Stores an item: `baseRevision` undefined creates it (`CONFLICT` when it exists), otherwise it
   * replaces that revision (`CONFLICT` on a mismatch, `NOT_FOUND` when missing).
   */
  saveItem(
    userId: UserId,
    key: string,
    item: { readonly id: string; readonly value: unknown; readonly updatedAt: number },
    baseRevision: number | undefined,
  ): Promise<Result<UserDataItem, DomainError>>;
  /** Deletes an item at `baseRevision`; `CONFLICT` on a mismatch, `NOT_FOUND` when missing. */
  deleteItem(
    userId: UserId,
    key: string,
    id: string,
    baseRevision: number,
  ): Promise<Result<void, DomainError>>;
}
