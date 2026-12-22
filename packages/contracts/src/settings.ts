import { z } from "zod";
import { ConflictPolicySchema, IdSchema, VfsPathSchema } from "./common.ts";

export const UserSchema = z.object({ id: IdSchema, displayName: z.string() });

/**
 * The caller and what the server allows them (`GET /me`, API 5.4.0): `maxUploadFileBytes` is
 * `uploads.maxFileMegabytes`, so the web app refuses a larger file before sending it (m6-plan
 * item 10); the server enforces it anyway.
 */
export const MeResponseSchema = UserSchema.extend({
  limits: z.strictObject({ maxUploadFileBytes: z.int().positive() }),
});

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

/**
 * `PATCH /me/settings` with `If-Match`: any subset of settings; unknown keys are rejected.
 * `homeFolder: null` removes the home folder (API 5.2.0).
 */
export const UserSettingsPatchSchema = UserSettingsSchema.partial()
  .extend({ homeFolder: VfsPathSchema.nullable().optional() })
  .strict();

/** Most tabs per panel (the workspace's limit, also of a saved tab set). */
export const MAX_TABS_PER_PANEL = 50;

export type UserDto = z.infer<typeof UserSchema>;
export type MeResponseDto = z.infer<typeof MeResponseSchema>;
export type UserSettingsDto = z.infer<typeof UserSettingsSchema>;
export type ActionBarOrderDto = z.infer<typeof ActionBarOrderSchema>;
