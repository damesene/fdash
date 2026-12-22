import type { DomainError, Result, UserId } from "@fdash-app/domain";
import type { Revisioned, UserSettings, UserSettingsPatch } from "../settings.ts";

/**
 * Personal settings per user.
 *
 * Promises: `get` returns defaults for a user without stored settings; `update` merges the patch
 * into the stored settings and stores the result atomically (`IO_ERROR` when that fails). The patch is
 * validated against the contract at the boundary; stored files are validated when read (an invalid
 * file is an `IO_ERROR` naming the file, never silently replaced).
 */
export interface UserSettingsRepository {
  get(userId: UserId): Promise<Result<Revisioned<UserSettings>, DomainError>>;
  /** Applies `patch` when the stored revision is `baseRevision`; otherwise `CONFLICT`. */
  update(
    userId: UserId,
    patch: UserSettingsPatch,
    baseRevision: number,
  ): Promise<Result<Revisioned<UserSettings>, DomainError>>;
}
