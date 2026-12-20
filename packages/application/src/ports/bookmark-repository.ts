import type { DomainError, Result, UserId } from "@fdash/domain";
import type { Bookmark, Revisioned } from "../settings.ts";

/**
 * The bookmark list of each user, stored as one revisioned document (ADR-0019) like the settings:
 * a change replaces the whole list.
 *
 * Promises: `get` returns an empty list at revision 0 for a user without stored bookmarks; `replace`
 * stores atomically (`IO_ERROR` when that fails). Stored data is validated when read (an invalid
 * file is an `IO_ERROR` naming the file, never silently replaced).
 */
export interface BookmarkRepository {
  get(userId: UserId): Promise<Result<Revisioned<readonly Bookmark[]>, DomainError>>;
  /** Replaces the list when the stored revision is `baseRevision`; otherwise `CONFLICT`. */
  replace(
    userId: UserId,
    bookmarks: readonly Bookmark[],
    baseRevision: number,
  ): Promise<Result<Revisioned<readonly Bookmark[]>, DomainError>>;
}
