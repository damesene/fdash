import type { UserCollectionDefinition, UserDataValue, UserDocumentDefinition } from "@fdash-app/contracts";
import {
  type ClientResult,
  type CoreClient,
  type CoreClientError,
  changeDocument,
  readDocument,
  readItems,
  type StoredDocument,
  type StoredItem,
} from "@fdash-app/web-core";
import { type QueryClient, QueryObserver } from "@tanstack/react-query";
import { callValue } from "../core-call.ts";

/** The query of a key's per-user data (ADR-0032); `userData.changed` events refresh it. */
export const userDataQueryKey = (key: string) => ["userData", key] as const;

/** A document kept current: its value (the declaration's empty value until it loaded). */
interface UserDocument<D extends UserDocumentDefinition> {
  readonly subscribe: (listener: () => void) => () => void;
  readonly value: UserDataValue<D>;
  /** Changes the value and saves it; resolves to the error or `null`. */
  change(change: (value: UserDataValue<D>) => UserDataValue<D>): Promise<CoreClientError | null>;
}

/** A collection kept current: its items (none until they loaded). */
interface UserCollection<D extends UserCollectionDefinition> {
  readonly subscribe: (listener: () => void) => () => void;
  readonly items: readonly StoredItem<UserDataValue<D>>[];
  /** Stores an item (creates it without `baseRevision`); resolves to the error or `null`. */
  save(id: string, value: UserDataValue<D>, baseRevision?: number): Promise<CoreClientError | null>;
  /** Deletes an item at the revision last read; resolves to the error or `null`. */
  remove(id: string, baseRevision: number): Promise<CoreClientError | null>;
}

/** What a module gets to keep its per-user data (`ModuleHost.userData`). */
export interface UserDataAccess {
  document<D extends UserDocumentDefinition>(definition: D): UserDocument<D>;
  collection<D extends UserCollectionDefinition>(definition: D): UserCollection<D>;
}

/** Watches one query while it has listeners (the query loads on the first one). */
class Watched<T> {
  readonly #observer: QueryObserver<T>;

  constructor(queryClient: QueryClient, key: string, load: () => Promise<T>) {
    this.#observer = new QueryObserver<T>(queryClient, { queryKey: userDataQueryKey(key), queryFn: load });
  }

  readonly subscribe = (listener: () => void): (() => void) => this.#observer.subscribe(() => listener());

  get data(): T | undefined {
    return this.#observer.getCurrentResult().data;
  }
}

/**
 * A document of the per-user data store kept current for a module: its value (the declaration's
 * empty value until it loaded) and changes based on the revision last read.
 */
class UserDocumentSync<D extends UserDocumentDefinition> implements UserDocument<D> {
  readonly #client: CoreClient;
  readonly #queryClient: QueryClient;
  readonly #definition: D;
  readonly #watched: Watched<StoredDocument<UserDataValue<D>>>;

  constructor(client: CoreClient, queryClient: QueryClient, definition: D) {
    this.#client = client;
    this.#queryClient = queryClient;
    this.#definition = definition;
    this.#watched = new Watched(queryClient, definition.key, () =>
      callValue(readDocument(client, definition)),
    );
  }

  readonly subscribe = (listener: () => void): (() => void) => this.#watched.subscribe(listener);

  get value(): UserDataValue<D> {
    return this.#watched.data?.value ?? (this.#definition.empty as UserDataValue<D>);
  }

  /** Changes the value and saves it; resolves to the error or `null`. */
  async change(change: (value: UserDataValue<D>) => UserDataValue<D>): Promise<CoreClientError | null> {
    const saved = await changeDocument(this.#client, this.#definition, this.#watched.data, change);
    if (!saved.ok) return saved.error;
    this.#queryClient.setQueryData(userDataQueryKey(this.#definition.key), saved.value);
    return null;
  }
}

/** A collection of the per-user data store kept current for a module. */
class UserCollectionSync<D extends UserCollectionDefinition> implements UserCollection<D> {
  readonly #client: CoreClient;
  readonly #queryClient: QueryClient;
  readonly #definition: D;
  readonly #watched: Watched<readonly StoredItem<UserDataValue<D>>[]>;

  constructor(client: CoreClient, queryClient: QueryClient, definition: D) {
    this.#client = client;
    this.#queryClient = queryClient;
    this.#definition = definition;
    this.#watched = new Watched(queryClient, definition.key, () => callValue(readItems(client, definition)));
  }

  readonly subscribe = (listener: () => void): (() => void) => this.#watched.subscribe(listener);

  /** The items, in the order they were created; none until they loaded. */
  get items(): readonly StoredItem<UserDataValue<D>>[] {
    return this.#watched.data ?? [];
  }

  /** Stores an item (creates it without `baseRevision`); resolves to the error or `null`. */
  save(id: string, value: UserDataValue<D>, baseRevision?: number): Promise<CoreClientError | null> {
    return this.#settle(
      this.#client.saveUserDataItem({
        params: { key: this.#definition.key, id },
        body: { value },
        ...(baseRevision === undefined ? {} : { revision: baseRevision }),
      }),
    );
  }

  /** Deletes an item at the revision last read; resolves to the error or `null`. */
  remove(id: string, baseRevision: number): Promise<CoreClientError | null> {
    return this.#settle(
      this.#client.deleteUserDataItem({ params: { key: this.#definition.key, id }, revision: baseRevision }),
    );
  }

  async #settle(call: Promise<ClientResult<unknown>>): Promise<CoreClientError | null> {
    const result = await call;
    void this.#queryClient.invalidateQueries({ queryKey: userDataQueryKey(this.#definition.key) });
    return result.ok ? null : result.error;
  }
}

/** The per-user data of modules, reached through one client and query cache. */
export function userDataAccess(client: CoreClient, queryClient: QueryClient): UserDataAccess {
  return {
    document: (definition) => new UserDocumentSync(client, queryClient, definition),
    collection: (definition) => new UserCollectionSync(client, queryClient, definition),
  };
}
