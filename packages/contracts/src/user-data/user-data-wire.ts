import { z } from "zod";
import { IdSchema, TimestampSchema } from "../common.ts";
import { RevisionSchema } from "../settings.ts";
import { USER_DATA_KEY_PATTERN } from "./define-user-data.ts";

/** A registered user data key (`USER_DATA_KEY_PATTERN`). */
export const UserDataKeySchema = z.string().regex(USER_DATA_KEY_PATTERN);

export const UserDataKeyParams = z.object({ key: UserDataKeySchema });
export const UserDataItemParams = z.object({ key: UserDataKeySchema, id: IdSchema });

/** `GET /me/data/:key` of a document, and the result of a change: revision 0 when never stored. */
export const UserDocumentResponseSchema = z.object({
  shape: z.literal("document"),
  key: UserDataKeySchema,
  revision: RevisionSchema,
  /** Valid for the key's declaration (`defineUserData`); the client checks it with that schema. */
  value: z.unknown(),
});

/**
 * One item of a collection. Its revision grows on every change and never repeats for an id, also
 * after the item was deleted and created again (a counter per user file, so it may skip numbers).
 */
export const UserDataItemSchema = z.object({
  id: IdSchema,
  revision: z.int().positive(),
  updatedAt: TimestampSchema,
  value: z.unknown(),
});

/** `GET /me/data/:key` of a collection: every item, in the order they were created. */
export const UserCollectionResponseSchema = z.object({
  shape: z.literal("collection"),
  key: UserDataKeySchema,
  items: z.array(UserDataItemSchema),
});

export const UserDataResponseSchema = z.discriminatedUnion("shape", [
  UserDocumentResponseSchema,
  UserCollectionResponseSchema,
]);

/**
 * `PUT /me/data/:key` (a document, `If-Match` required) and `PUT /me/data/:key/:id` (an item; without
 * `If-Match` it creates the item). The value must be valid for the key's declaration.
 */
export const SaveUserDataRequestSchema = z.strictObject({ value: z.unknown() });

export type UserDocumentResponseDto = z.infer<typeof UserDocumentResponseSchema>;
export type UserCollectionResponseDto = z.infer<typeof UserCollectionResponseSchema>;
export type UserDataResponseDto = z.infer<typeof UserDataResponseSchema>;
export type UserDataItemDto = z.infer<typeof UserDataItemSchema>;
