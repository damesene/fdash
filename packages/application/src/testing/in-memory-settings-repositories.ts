import { type DomainError, domainError, err, ok, type Result, type UserId } from "@fdash/domain";
import type { TabSetRepository } from "../ports/tab-set-repository.ts";
import type { UserSettingsRepository } from "../ports/user-settings-repository.ts";
import {
  DEFAULT_USER_SETTINGS,
  type TabSet,
  type UserSettings,
  type UserSettingsPatch,
} from "../settings.ts";

export class InMemoryUserSettingsRepository implements UserSettingsRepository {
  readonly #settings = new Map<UserId, UserSettings>();

  async get(userId: UserId): Promise<Result<UserSettings, DomainError>> {
    return ok(this.#settings.get(userId) ?? DEFAULT_USER_SETTINGS);
  }

  async update(userId: UserId, patch: UserSettingsPatch): Promise<Result<UserSettings, DomainError>> {
    const merged: UserSettings = { ...(this.#settings.get(userId) ?? DEFAULT_USER_SETTINGS), ...patch };
    this.#settings.set(userId, merged);
    return ok(merged);
  }
}

export class InMemoryTabSetRepository implements TabSetRepository {
  readonly #sets = new Map<string, TabSet>();

  async list(ownerId: UserId): Promise<Result<readonly TabSet[], DomainError>> {
    return ok([...this.#sets.values()].filter((set) => set.ownerId === ownerId));
  }

  async save(ownerId: UserId, tabSet: TabSet): Promise<Result<void, DomainError>> {
    if (tabSet.ownerId !== ownerId) {
      return err(domainError("VALIDATION_ERROR", "Tab set owner mismatch"));
    }
    const existing = this.#sets.get(tabSet.id);
    if (existing !== undefined && existing.ownerId !== ownerId) {
      return err(domainError("NOT_FOUND", "Tab set not found", { id: tabSet.id }));
    }
    this.#sets.set(tabSet.id, tabSet);
    return ok();
  }

  async delete(ownerId: UserId, id: string): Promise<Result<void, DomainError>> {
    if (this.#sets.get(id)?.ownerId !== ownerId) {
      return err(domainError("NOT_FOUND", "Tab set not found", { id }));
    }
    this.#sets.delete(id);
    return ok();
  }
}
