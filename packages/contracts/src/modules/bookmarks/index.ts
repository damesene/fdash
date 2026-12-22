/**
 * Bookmarks (ADR-0031, ADR-0032): the per-user data of the bookmarks module, one document with the
 * list in the user's order. Removing the module: see web-core's `modules/bookmarks/index.ts`.
 */
import { z } from "zod";
import { VfsPathSchema } from "../../common.ts";
import { defineUserData } from "../../user-data/define-user-data.ts";

/** Most bookmarks a user keeps; the whole list travels in one request. */
export const MAX_BOOKMARKS = 1000;

/** A bookmarked folder with an optional label (shown instead of its path). */
export const BookmarkSchema = z.strictObject({
  path: VfsPathSchema,
  label: z.string().min(1).max(200).optional(),
});

export type BookmarkDto = z.infer<typeof BookmarkSchema>;

/**
 * `users/<userId>/bookmarks.json`. Version 2: the store's envelope; a version 1 file (the former
 * `/me/bookmarks` repository) is moved aside (no migrations until v1).
 */
export const BOOKMARKS_DATA = defineUserData({
  key: "bookmarks",
  shape: "document",
  schema: z.array(BookmarkSchema).max(MAX_BOOKMARKS),
  schemaVersion: 2,
  limits: {},
  empty: [],
});
