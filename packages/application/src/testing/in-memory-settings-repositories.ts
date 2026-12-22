import { type DomainError, domainError, err, ok, type Result, type UserId } from "@fdash-app/domain";
import type { UserSettingsRepository } from "../ports/user-settings-repository.ts";
import {
  applySettingsPatch,
  DEFAULT_USER_SETTINGS,
  type Revisioned,
  type UserSettings,
  type UserSettingsPatch,
} from "../settings.ts";

function conflict(current: number): DomainError {
  return domainError("CONFLICT", "The data was changed elsewhere; reload and try again", {
    currentRevision: current,
  });
}

export class InMemoryUserSettingsRepository implements UserSettingsRepository {
  readonly #settings = new Map<UserId, Revisioned<UserSettings>>();

  async get(userId: UserId): Promise<Result<Revisioned<UserSettings>, DomainError>> {
    return ok(this.#settings.get(userId) ?? { value: DEFAULT_USER_SETTINGS, revision: 0 });
  }

  async update(
    userId: UserId,
    patch: UserSettingsPatch,
    baseRevision: number,
  ): Promise<Result<Revisioned<UserSettings>, DomainError>> {
    const current = this.#settings.get(userId) ?? { value: DEFAULT_USER_SETTINGS, revision: 0 };
    if (current.revision !== baseRevision) {
      return err(conflict(current.revision));
    }
    const next = { value: applySettingsPatch(current.value, patch), revision: current.revision + 1 };
    this.#settings.set(userId, next);
    return ok(next);
  }
}
