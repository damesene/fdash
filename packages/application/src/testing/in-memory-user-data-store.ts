import { type DomainError, domainError, err, ok, type Result, type UserId } from "@fdash-app/domain";
import type { UserDataItem, UserDataKey, UserDataStore } from "../ports/user-data-store.ts";
import type { Revisioned } from "../settings.ts";

interface Collection {
  readonly items: readonly UserDataItem[];
  readonly lastRevision: number;
}

function conflict(current: number): DomainError {
  return domainError("CONFLICT", "The data was changed elsewhere; reload and try again", {
    currentRevision: current,
  });
}

/**
 * The per-user data store in memory, with the rules of the port (ADR-0032): revisions, a counter per
 * user and key for items, `maxItems`. `empty` gives a document key's value at revision 0 (`null`
 * when not given).
 */
export class InMemoryUserDataStore implements UserDataStore {
  readonly #keys: readonly UserDataKey[];
  readonly #empty: Readonly<Record<string, unknown>>;
  readonly #documents = new Map<string, Revisioned<unknown>>();
  readonly #collections = new Map<string, Collection>();

  constructor(keys: readonly UserDataKey[], empty: Readonly<Record<string, unknown>> = {}) {
    this.#keys = keys;
    this.#empty = empty;
  }

  async getDocument(userId: UserId, key: string): Promise<Result<Revisioned<unknown>, DomainError>> {
    const known = this.#known(key, "document");
    if (!known.ok) return known;
    return ok(this.#documents.get(`${userId}/${key}`) ?? { value: this.#empty[key] ?? null, revision: 0 });
  }

  async replaceDocument(
    userId: UserId,
    key: string,
    value: unknown,
    baseRevision: number,
  ): Promise<Result<Revisioned<unknown>, DomainError>> {
    const current = await this.getDocument(userId, key);
    if (!current.ok) return current;
    if (current.value.revision !== baseRevision) return err(conflict(current.value.revision));
    const next = { value, revision: current.value.revision + 1 };
    this.#documents.set(`${userId}/${key}`, next);
    return ok(next);
  }

  async listItems(userId: UserId, key: string): Promise<Result<readonly UserDataItem[], DomainError>> {
    const collection = this.#collection(userId, key);
    return collection.ok ? ok(collection.value.items) : collection;
  }

  async saveItem(
    userId: UserId,
    key: string,
    item: { readonly id: string; readonly value: unknown; readonly updatedAt: number },
    baseRevision: number | undefined,
  ): Promise<Result<UserDataItem, DomainError>> {
    const collection = this.#collection(userId, key);
    if (!collection.ok) return collection;
    const { items, lastRevision } = collection.value;
    const existing = items.find((candidate) => candidate.id === item.id);
    if (existing === undefined && baseRevision !== undefined) {
      return err(domainError("NOT_FOUND", "Item not found", { key, id: item.id }));
    }
    if (existing !== undefined && existing.revision !== baseRevision) return err(conflict(existing.revision));
    const maxItems = this.#keys.find((candidate) => candidate.key === key)?.maxItems;
    if (existing === undefined && maxItems !== undefined && items.length >= maxItems) {
      return err(
        domainError("VALIDATION_ERROR", `At most ${maxItems} items can be saved`, { limit: maxItems }),
      );
    }
    const stored: UserDataItem = { ...item, revision: lastRevision + 1 };
    this.#collections.set(`${userId}/${key}`, {
      items:
        existing === undefined ? [...items, stored] : items.map((old) => (old.id === item.id ? stored : old)),
      lastRevision: stored.revision,
    });
    return ok(stored);
  }

  async deleteItem(
    userId: UserId,
    key: string,
    id: string,
    baseRevision: number,
  ): Promise<Result<void, DomainError>> {
    const collection = this.#collection(userId, key);
    if (!collection.ok) return collection;
    const existing = collection.value.items.find((candidate) => candidate.id === id);
    if (existing === undefined) return err(domainError("NOT_FOUND", "Item not found", { key, id }));
    if (existing.revision !== baseRevision) return err(conflict(existing.revision));
    this.#collections.set(`${userId}/${key}`, {
      items: collection.value.items.filter((item) => item.id !== id),
      lastRevision: collection.value.lastRevision,
    });
    return ok();
  }

  #collection(userId: UserId, key: string): Result<Collection, DomainError> {
    const known = this.#known(key, "collection");
    if (!known.ok) return known;
    return ok(this.#collections.get(`${userId}/${key}`) ?? { items: [], lastRevision: 0 });
  }

  #known(key: string, shape: UserDataKey["shape"]): Result<void, DomainError> {
    return this.#keys.some((candidate) => candidate.key === key && candidate.shape === shape)
      ? ok()
      : err(domainError("NOT_FOUND", "Unknown user data key", { key }));
  }
}
