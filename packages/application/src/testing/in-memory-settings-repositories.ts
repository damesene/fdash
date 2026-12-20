import { type DomainError, domainError, err, ok, type Result, type UserId } from "@fdash/domain";
import type { BookmarkRepository } from "../ports/bookmark-repository.ts";
import type { TabSetRepository } from "../ports/tab-set-repository.ts";
import type { UserSettingsRepository } from "../ports/user-settings-repository.ts";
import {
  type Bookmark,
  DEFAULT_USER_SETTINGS,
  type Revisioned,
  type TabSet,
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
    const next = { value: { ...current.value, ...patch }, revision: current.revision + 1 };
    this.#settings.set(userId, next);
    return ok(next);
  }
}

export class InMemoryTabSetRepository implements TabSetRepository {
  readonly #sets = new Map<string, TabSet>();
  /** Highest revision given per owner, so revisions never repeat after a delete. */
  readonly #lastRevision = new Map<UserId, number>();

  async list(ownerId: UserId): Promise<Result<readonly TabSet[], DomainError>> {
    return ok([...this.#sets.values()].filter((set) => set.ownerId === ownerId));
  }

  async save(
    ownerId: UserId,
    tabSet: Omit<TabSet, "revision">,
    baseRevision: number | undefined,
  ): Promise<Result<TabSet, DomainError>> {
    if (tabSet.ownerId !== ownerId) {
      return err(domainError("VALIDATION_ERROR", "Tab set owner mismatch"));
    }
    const existing = this.#sets.get(tabSet.id);
    if (existing !== undefined && existing.ownerId !== ownerId) {
      return err(domainError("NOT_FOUND", "Tab set not found", { id: tabSet.id }));
    }
    if ((existing?.revision ?? undefined) !== baseRevision) {
      return existing === undefined
        ? err(domainError("NOT_FOUND", "Tab set not found", { id: tabSet.id }))
        : err(conflict(existing.revision));
    }
    const revision = (this.#lastRevision.get(ownerId) ?? 0) + 1;
    this.#lastRevision.set(ownerId, revision);
    const stored: TabSet = { ...tabSet, revision };
    this.#sets.set(tabSet.id, stored);
    return ok(stored);
  }

  async delete(ownerId: UserId, id: string, baseRevision: number): Promise<Result<void, DomainError>> {
    const existing = this.#sets.get(id);
    if (existing?.ownerId !== ownerId) {
      return err(domainError("NOT_FOUND", "Tab set not found", { id }));
    }
    if (existing.revision !== baseRevision) {
      return err(conflict(existing.revision));
    }
    this.#sets.delete(id);
    return ok();
  }
}

export class InMemoryBookmarkRepository implements BookmarkRepository {
  readonly #lists = new Map<UserId, Revisioned<readonly Bookmark[]>>();

  async get(userId: UserId): Promise<Result<Revisioned<readonly Bookmark[]>, DomainError>> {
    return ok(this.#lists.get(userId) ?? { value: [], revision: 0 });
  }

  async replace(
    userId: UserId,
    bookmarks: readonly Bookmark[],
    baseRevision: number,
  ): Promise<Result<Revisioned<readonly Bookmark[]>, DomainError>> {
    const current = this.#lists.get(userId) ?? { value: [], revision: 0 };
    if (current.revision !== baseRevision) {
      return err(conflict(current.revision));
    }
    const next = { value: [...bookmarks], revision: current.revision + 1 };
    this.#lists.set(userId, next);
    return ok(next);
  }
}
