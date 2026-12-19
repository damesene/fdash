import type { DomainError, Result, UserId } from "@fdash/domain";
import type { UserSettings, UserSettingsPatch } from "../settings.ts";

/**
 * Personal settings per user.
 *
 * Promises: `get` returns defaults for a user without stored settings; `update` validates the
 * merged result (`VALIDATION_ERROR`) and stores it atomically (`IO_ERROR` when that fails).
 */
export interface UserSettingsRepository {
  get(userId: UserId): Promise<Result<UserSettings, DomainError>>;
  update(userId: UserId, patch: UserSettingsPatch): Promise<Result<UserSettings, DomainError>>;
}
