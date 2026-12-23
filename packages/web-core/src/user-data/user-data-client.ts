/**
 * The client side of the per-user data store (ADR-0032): reads a key's data and checks it with the
 * key's declaration (`defineUserData`), and changes a document based on the revision last read,
 * reapplying the change once on top of a newer one when another device changed it meanwhile.
 */
import type {
  UserCollectionDefinition,
  UserDataItemDto,
  UserDataResponseDto,
  UserDataValue,
  UserDocumentDefinition,
} from "@fdash-app/contracts";
import type { ClientResult, CoreClient, CoreClientError } from "../ports/core-client.ts";

/** A document as last read: its checked value and revision (0: never stored). */
export interface StoredDocument<T> {
  readonly revision: number;
  readonly value: T;
}

/** A collection item with its checked value. */
export interface StoredItem<T> extends Omit<UserDataItemDto, "value"> {
  readonly value: T;
}

const protocol = (message: string): ClientResult<never> => ({
  ok: false,
  error: { kind: "protocol", message },
});

/** A document answer checked with its declaration. */
export function documentOf<D extends UserDocumentDefinition>(
  definition: D,
  response: UserDataResponseDto,
): ClientResult<StoredDocument<UserDataValue<D>>> {
  if (response.shape !== "document") return protocol(`${definition.key} is not a document`);
  const value = definition.schema.safeParse(response.value);
  return value.success
    ? { ok: true, value: { revision: response.revision, value: value.data as UserDataValue<D> } }
    : protocol(`Invalid ${definition.key} from the core`);
}

/** A collection answer checked with its declaration; items the declaration refuses are left out. */
export function itemsOf<D extends UserCollectionDefinition>(
  definition: D,
  response: UserDataResponseDto,
): ClientResult<readonly StoredItem<UserDataValue<D>>[]> {
  if (response.shape !== "collection") return protocol(`${definition.key} is not a collection`);
  return {
    ok: true,
    value: response.items.flatMap((item) => {
      const value = definition.schema.safeParse(item.value);
      return value.success ? [{ ...item, value: value.data as UserDataValue<D> }] : [];
    }),
  };
}

/** Reads a document. */
export async function readDocument<D extends UserDocumentDefinition>(
  client: CoreClient,
  definition: D,
): Promise<ClientResult<StoredDocument<UserDataValue<D>>>> {
  const read = await client.getUserData({ params: { key: definition.key } });
  return read.ok ? documentOf(definition, read.value) : read;
}

/** Reads a collection's items. */
export async function readItems<D extends UserCollectionDefinition>(
  client: CoreClient,
  definition: D,
): Promise<ClientResult<readonly StoredItem<UserDataValue<D>>[]>> {
  const read = await client.getUserData({ params: { key: definition.key } });
  return read.ok ? itemsOf(definition, read.value) : read;
}

const isConflict = (error: CoreClientError) => error.kind === "api" && error.code === "CONFLICT";

/**
 * Changes a document based on `known` (read first when not given). When another device changed it
 * meanwhile (`CONFLICT`), it is read again and the same change is applied on top once.
 */
export async function changeDocument<D extends UserDocumentDefinition>(
  client: CoreClient,
  definition: D,
  known: StoredDocument<UserDataValue<D>> | undefined,
  change: (value: UserDataValue<D>) => UserDataValue<D>,
): Promise<ClientResult<StoredDocument<UserDataValue<D>>>> {
  const save = async (current: StoredDocument<UserDataValue<D>>) => {
    const saved = await client.saveUserDocument({
      params: { key: definition.key },
      body: { value: change(current.value) },
      revision: current.revision,
    });
    return saved.ok ? documentOf(definition, saved.value) : saved;
  };
  let current = known;
  if (current === undefined) {
    const read = await readDocument(client, definition);
    if (!read.ok) return read;
    current = read.value;
  }
  const first = await save(current);
  if (first.ok || !isConflict(first.error)) return first;
  const fresh = await readDocument(client, definition);
  return fresh.ok ? save(fresh.value) : fresh;
}
