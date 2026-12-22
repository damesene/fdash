import { z } from "zod";
import { ConflictPolicySchema, IdSchema, TimestampSchema, VfsPathSchema } from "./common.ts";

export const UserSchema = z.object({ id: IdSchema, displayName: z.string() });

/** Most commands one action bar list holds. */
export const MAX_ACTION_BAR_ITEMS = 200;

const ActionBarListSchema = z.array(z.string().min(1).max(200)).max(MAX_ACTION_BAR_ITEMS);

/**
 * The phone's action bar as the user ordered it (owner decision 2026-12-20): command ids for
 * browsing and for selection mode, the first ones shown as icons and the rest in More. An empty
 * list is the default order; the web app drops ids it does not know and appends commands missing
 * from a list, so the server stores the lists as they are.
 */
export const ActionBarOrderSchema = z.object({
  browsing: ActionBarListSchema,
  selection: ActionBarListSchema,
});

/**
 * The viewer the user chose per file extension ("Always use for .ext", owner decision 2026-12-21):
 * a lower-case extension with its dot (`.log`) to a viewer id (`text-viewer.text`). An extension
 * whose viewer is gone falls back to the default rule.
 */
export const DefaultViewersSchema = z.record(
  z.string().regex(/^\.[a-z0-9]{1,32}$/),
  z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}\.[a-z0-9][a-z0-9.-]{0,63}$/),
);

export const UserSettingsSchema = z.object({
  theme: z.enum(["system", "light", "dark"]),
  dateFormat: z.enum(["locale", "iso"]),
  sizeFormat: z.enum(["binary", "decimal"]),
  keymap: z.record(z.string(), z.array(z.string())),
  defaultConflictPolicy: ConflictPolicySchema,
  newTabLocation: z.enum(["home", "current"]),
  defaultViewMode: z.enum(["details", "compact"]),
  defaultSort: z.object({ key: z.enum(["name", "ext", "size", "mtime"]), dir: z.enum(["asc", "desc"]) }),
  showHidden: z.boolean(),
  homeFolder: VfsPathSchema.optional(),
  actionBar: ActionBarOrderSchema,
  defaultViewers: DefaultViewersSchema,
});

/**
 * User data carries a revision (D2): it grows by one on every change, 0 means never stored. A
 * change names the revision it is based on in `If-Match` (`RouteContract.revision`); when the data
 * changed meanwhile the server answers `CONFLICT` with `details.currentRevision`, and the client
 * reloads and reapplies. Responses carry the revision in the body and as `ETag`.
 */
export const RevisionSchema = z.int().nonnegative();

/** `GET /me/settings` and the result of a change. */
export const UserSettingsResponseSchema = z.object({
  revision: RevisionSchema,
  settings: UserSettingsSchema,
});

/** `PATCH /me/settings` with `If-Match`: any subset of settings; unknown keys are rejected. */
export const UserSettingsPatchSchema = UserSettingsSchema.partial().strict();

/** Most tab sets a user keeps; the server refuses to create one more (`VALIDATION_ERROR`). */
export const MAX_TAB_SETS = 200;

/** Most tabs per panel in a saved tab set. */
export const MAX_TABS_PER_PANEL = 50;

const TabSetPanelSchema = z.array(VfsPathSchema).max(MAX_TABS_PER_PANEL);

/**
 * A saved tab set. Its revision grows on every change and never repeats for an id, also after the
 * set was deleted and created again (it comes from a counter per user, so it may skip numbers).
 */
export const TabSetSchema = z.object({
  id: IdSchema,
  name: z.string().min(1).max(200),
  panels: z.tuple([TabSetPanelSchema, TabSetPanelSchema]),
  updatedAt: TimestampSchema,
  revision: RevisionSchema,
});

/** `PUT /me/tab-sets/:id`: without `If-Match` it creates the set; with it, it replaces that revision. */
export const SaveTabSetRequestSchema = z.strictObject({
  name: TabSetSchema.shape.name,
  panels: TabSetSchema.shape.panels,
});

/** Most bookmarks a user keeps; the whole list travels in one request. */
export const MAX_BOOKMARKS = 1000;

/** A bookmarked folder with an optional label (shown instead of the folder name). */
export const BookmarkSchema = z.strictObject({
  path: VfsPathSchema,
  label: z.string().min(1).max(200).optional(),
});

/** `GET /me/bookmarks` and the result of a change: the whole list, in the user's order. */
export const BookmarksResponseSchema = z.object({
  revision: RevisionSchema,
  bookmarks: z.array(BookmarkSchema).max(MAX_BOOKMARKS),
});

/**
 * `PUT /me/bookmarks` with `If-Match`: replaces the whole list (adding, removing and reordering are
 * all one call), like settings: revision 0 when none were ever stored.
 */
export const SaveBookmarksRequestSchema = z.strictObject({
  bookmarks: BookmarksResponseSchema.shape.bookmarks,
});

export type UserDto = z.infer<typeof UserSchema>;
export type UserSettingsDto = z.infer<typeof UserSettingsSchema>;
export type ActionBarOrderDto = z.infer<typeof ActionBarOrderSchema>;
export type TabSetDto = z.infer<typeof TabSetSchema>;
export type BookmarkDto = z.infer<typeof BookmarkSchema>;
