import { type DomainError, domainError, err, ok, type Result, type UserIdentity } from "@fdash-app/domain";
import type { AccessAction, AccessPolicy } from "../ports/access-policy.ts";
import type { Clock } from "../ports/clock.ts";
import type { EventPublisher } from "../ports/event-publisher.ts";
import type { UserDataItem, UserDataKey, UserDataShape, UserDataStore } from "../ports/user-data-store.ts";
import type { Revisioned } from "../settings.ts";

/** Dependencies of the use cases on features' per-user data (ADR-0032). */
export interface UserDataStoreDeps {
  readonly userData: UserDataStore;
  /** The declared keys (the contracts' registry, mapped at the composition root). */
  readonly userDataKeys: readonly UserDataKey[];
  readonly access: AccessPolicy;
  /** Tells the user's other open clients what changed. */
  readonly events: EventPublisher;
  readonly clock: Clock;
}

/** What `GetUserData` answers: the document or the collection of the key. */
export type UserDataContent =
  | { readonly shape: "document"; readonly document: Revisioned<unknown> }
  | { readonly shape: "collection"; readonly items: readonly UserDataItem[] };

/** The access check of a user's own data, then the key's declaration with the expected shape. */
async function checked(
  deps: UserDataStoreDeps,
  identity: UserIdentity,
  action: AccessAction,
  key: string,
  shape?: UserDataShape,
): Promise<Result<UserDataKey, DomainError>> {
  const allowed = await deps.access.check(identity, action, { kind: "settings", ownerId: identity.id });
  if (!allowed.ok) return allowed;
  const declared = deps.userDataKeys.find((candidate) => candidate.key === key);
  if (declared === undefined) return err(domainError("NOT_FOUND", "Unknown user data key", { key }));
  if (shape !== undefined && declared.shape !== shape) {
    return err(
      domainError("VALIDATION_ERROR", `The user data "${key}" is a ${declared.shape}`, {
        key,
        shape: declared.shape,
      }),
    );
  }
  return ok(declared);
}

/** The caller's data of one key: a document with its revision, or a collection's items. */
export class GetUserData {
  readonly #deps: UserDataStoreDeps;

  constructor(deps: UserDataStoreDeps) {
    this.#deps = deps;
  }

  async execute(identity: UserIdentity, key: string): Promise<Result<UserDataContent, DomainError>> {
    const declared = await checked(this.#deps, identity, "read", key);
    if (!declared.ok) return declared;
    if (declared.value.shape === "document") {
      const document = await this.#deps.userData.getDocument(identity.id, key);
      return document.ok ? ok({ shape: "document", document: document.value }) : document;
    }
    const items = await this.#deps.userData.listItems(identity.id, key);
    return items.ok ? ok({ shape: "collection", items: items.value }) : items;
  }
}

/**
 * Replaces a document, based on the revision the client saw (ADR-0019); announced as
 * `userData.changed` to the user's other clients.
 */
export class SaveUserDocument {
  readonly #deps: UserDataStoreDeps;

  constructor(deps: UserDataStoreDeps) {
    this.#deps = deps;
  }

  async execute(
    identity: UserIdentity,
    key: string,
    value: unknown,
    baseRevision: number,
  ): Promise<Result<Revisioned<unknown>, DomainError>> {
    const declared = await checked(this.#deps, identity, "write", key, "document");
    if (!declared.ok) return declared;
    const saved = await this.#deps.userData.replaceDocument(identity.id, key, value, baseRevision);
    if (saved.ok) {
      this.#deps.events.publish({
        type: "userData.changed",
        userId: identity.id,
        key,
        revision: saved.value.revision,
      });
    }
    return saved;
  }
}

/** Creates an item (`baseRevision` undefined) or replaces the revision the client saw. */
export class SaveUserDataItem {
  readonly #deps: UserDataStoreDeps;

  constructor(deps: UserDataStoreDeps) {
    this.#deps = deps;
  }

  async execute(
    identity: UserIdentity,
    key: string,
    item: { readonly id: string; readonly value: unknown },
    baseRevision: number | undefined,
  ): Promise<Result<UserDataItem, DomainError>> {
    const declared = await checked(this.#deps, identity, "write", key, "collection");
    if (!declared.ok) return declared;
    const saved = await this.#deps.userData.saveItem(
      identity.id,
      key,
      { ...item, updatedAt: this.#deps.clock.now() },
      baseRevision,
    );
    if (saved.ok) {
      this.#deps.events.publish({
        type: "userData.changed",
        userId: identity.id,
        key,
        id: saved.value.id,
        revision: saved.value.revision,
      });
    }
    return saved;
  }
}

/** Deletes an item at the revision the client saw; announced without a revision. */
export class DeleteUserDataItem {
  readonly #deps: UserDataStoreDeps;

  constructor(deps: UserDataStoreDeps) {
    this.#deps = deps;
  }

  async execute(
    identity: UserIdentity,
    key: string,
    id: string,
    baseRevision: number,
  ): Promise<Result<void, DomainError>> {
    const declared = await checked(this.#deps, identity, "write", key, "collection");
    if (!declared.ok) return declared;
    const deleted = await this.#deps.userData.deleteItem(identity.id, key, id, baseRevision);
    if (deleted.ok) this.#deps.events.publish({ type: "userData.changed", userId: identity.id, key, id });
    return deleted;
  }
}
