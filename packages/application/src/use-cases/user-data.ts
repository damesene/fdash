import type { DomainError, Result, UserIdentity, VfsPath } from "@fdash/domain";
import type { AccessAction, AccessPolicy } from "../ports/access-policy.ts";
import type { BookmarkRepository } from "../ports/bookmark-repository.ts";
import type { Clock } from "../ports/clock.ts";
import type { EventPublisher } from "../ports/event-publisher.ts";
import type { TabSetRepository } from "../ports/tab-set-repository.ts";
import type { Bookmark, Revisioned, TabSet } from "../settings.ts";

/** Dependencies of the use cases on a user's saved tab sets and bookmarks. */
export interface UserDataDeps {
  readonly tabSets: TabSetRepository;
  readonly bookmarks: BookmarkRepository;
  readonly access: AccessPolicy;
  /** Tells the user's other open clients what changed. */
  readonly events: EventPublisher;
  readonly clock: Clock;
}

/** What a client sends to store a tab set; owner, time and revision come from the core. */
export interface TabSetInput {
  readonly id: string;
  readonly name: string;
  readonly panels: readonly [readonly VfsPath[], readonly VfsPath[]];
}

function checkOwnData(
  deps: Pick<UserDataDeps, "access">,
  identity: UserIdentity,
  action: AccessAction,
): Promise<Result<void, DomainError>> {
  return deps.access.check(identity, action, { kind: "settings", ownerId: identity.id });
}

/** The caller's saved tab sets, each with its revision. */
export class ListTabSets {
  readonly #deps: UserDataDeps;

  constructor(deps: UserDataDeps) {
    this.#deps = deps;
  }

  async execute(identity: UserIdentity): Promise<Result<readonly TabSet[], DomainError>> {
    const allowed = await checkOwnData(this.#deps, identity, "read");
    if (!allowed.ok) return allowed;
    return this.#deps.tabSets.list(identity.id);
  }
}

/**
 * Creates a tab set (`baseRevision` undefined) or replaces the revision the client saw (ADR-0019).
 * A stored change is announced as `tabSets.changed` to the user's other clients.
 */
export class SaveTabSet {
  readonly #deps: UserDataDeps;

  constructor(deps: UserDataDeps) {
    this.#deps = deps;
  }

  async execute(
    identity: UserIdentity,
    input: TabSetInput,
    baseRevision: number | undefined,
  ): Promise<Result<TabSet, DomainError>> {
    const allowed = await checkOwnData(this.#deps, identity, "write");
    if (!allowed.ok) return allowed;
    const saved = await this.#deps.tabSets.save(
      identity.id,
      { ...input, ownerId: identity.id, updatedAt: this.#deps.clock.now() },
      baseRevision,
    );
    if (saved.ok) {
      this.#deps.events.publish({
        type: "tabSets.changed",
        userId: identity.id,
        id: saved.value.id,
        revision: saved.value.revision,
      });
    }
    return saved;
  }
}

/** Deletes a tab set at the revision the client saw; announced as `tabSets.changed` without revision. */
export class DeleteTabSet {
  readonly #deps: UserDataDeps;

  constructor(deps: UserDataDeps) {
    this.#deps = deps;
  }

  async execute(
    identity: UserIdentity,
    id: string,
    baseRevision: number,
  ): Promise<Result<void, DomainError>> {
    const allowed = await checkOwnData(this.#deps, identity, "write");
    if (!allowed.ok) return allowed;
    const deleted = await this.#deps.tabSets.delete(identity.id, id, baseRevision);
    if (deleted.ok) this.#deps.events.publish({ type: "tabSets.changed", userId: identity.id, id });
    return deleted;
  }
}

/** The caller's bookmarks with their revision; an empty list at revision 0 when never stored. */
export class GetBookmarks {
  readonly #deps: UserDataDeps;

  constructor(deps: UserDataDeps) {
    this.#deps = deps;
  }

  async execute(identity: UserIdentity): Promise<Result<Revisioned<readonly Bookmark[]>, DomainError>> {
    const allowed = await checkOwnData(this.#deps, identity, "read");
    if (!allowed.ok) return allowed;
    return this.#deps.bookmarks.get(identity.id);
  }
}

/**
 * Replaces the caller's bookmark list, based on the revision the client saw (ADR-0019); announced as
 * `bookmarks.changed` to the user's other clients.
 */
export class SaveBookmarks {
  readonly #deps: UserDataDeps;

  constructor(deps: UserDataDeps) {
    this.#deps = deps;
  }

  async execute(
    identity: UserIdentity,
    bookmarks: readonly Bookmark[],
    baseRevision: number,
  ): Promise<Result<Revisioned<readonly Bookmark[]>, DomainError>> {
    const allowed = await checkOwnData(this.#deps, identity, "write");
    if (!allowed.ok) return allowed;
    const saved = await this.#deps.bookmarks.replace(identity.id, bookmarks, baseRevision);
    if (saved.ok) {
      this.#deps.events.publish({
        type: "bookmarks.changed",
        userId: identity.id,
        revision: saved.value.revision,
      });
    }
    return saved;
  }
}
