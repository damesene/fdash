import type { z } from "zod";

/**
 * Per-user data of a feature (ADR-0032), stored by the core in `users/<userId>/<key>.json`:
 *
 * - a `document` is one value with one revision (bookmarks): `GET` and `PUT /me/data/:key`;
 * - a `collection` holds items by id, each with its own revision (tab sets): `GET /me/data/:key`,
 *   `PUT` and `DELETE /me/data/:key/:id`.
 */
export type UserDataShape = "document" | "collection";

/** Keys name files: lower-case letters, digits and `-`, starting with a letter. */
export const USER_DATA_KEY_PATTERN = /^[a-z][a-z0-9-]{0,63}$/;

/** Keys the core uses for its own files under `users/<userId>/`; a feature cannot take them. */
export const RESERVED_USER_DATA_KEYS: readonly string[] = ["settings"];

/** Largest stored value (its JSON text) when a declaration names no smaller limit. */
export const DEFAULT_MAX_USER_DATA_VALUE_BYTES = 256 * 1024;

export interface UserDataLimits {
  /** Collections only: most items a user keeps; creating one more is `VALIDATION_ERROR`. */
  readonly maxItems?: number;
  /** Largest value (one document, one item) as JSON text, in bytes. */
  readonly maxValueBytes?: number;
}

interface UserDataBase<S extends z.ZodType> {
  readonly key: string;
  /** Validates a value on the way in (HTTP), on the way out (client) and when read from disk. */
  readonly schema: S;
  /**
   * The stored format's version. Until v1 a stored file of an older version is not migrated: it is
   * moved aside (`<key>.json.old`) with a logged warning and the feature starts empty (AGENTS.md).
   */
  readonly schemaVersion: number;
  readonly limits: UserDataLimits;
}

export interface UserDocumentDefinition<S extends z.ZodType = z.ZodType> extends UserDataBase<S> {
  readonly shape: "document";
  /** The value of a user who never stored one (revision 0). */
  readonly empty: z.output<S>;
}

export interface UserCollectionDefinition<S extends z.ZodType = z.ZodType> extends UserDataBase<S> {
  readonly shape: "collection";
}

export type UserDataDefinition<S extends z.ZodType = z.ZodType> =
  UserDocumentDefinition<S> | UserCollectionDefinition<S>;

/** The value type of a declaration (a document's value, a collection item's value). */
export type UserDataValue<D extends UserDataDefinition> = z.output<D["schema"]>;

/**
 * Declares a feature's per-user data. The declaration goes into the one registry of known keys
 * (`modules/registry.ts`), which server and client both read; the server refuses every other key.
 */
export function defineUserData<S extends z.ZodType, D extends UserDataDefinition<S>>(definition: D): D {
  if (!USER_DATA_KEY_PATTERN.test(definition.key) || RESERVED_USER_DATA_KEYS.includes(definition.key)) {
    throw new Error(`Unusable user data key: ${JSON.stringify(definition.key)}`);
  }
  if (!Number.isInteger(definition.schemaVersion) || definition.schemaVersion < 1) {
    throw new Error(`User data ${definition.key}: schemaVersion must be a positive integer`);
  }
  return definition;
}

/** The value size limit of a declaration. */
export function maxValueBytes(definition: UserDataDefinition): number {
  return definition.limits.maxValueBytes ?? DEFAULT_MAX_USER_DATA_VALUE_BYTES;
}
