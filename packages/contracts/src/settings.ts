import { z } from "zod";
import { ConflictPolicySchema, IdSchema, TimestampSchema, VfsPathSchema } from "./common.ts";

export const UserSchema = z.object({ id: IdSchema, displayName: z.string() });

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
});

/**
 * User data carries a revision (D2): it grows by one on every change, 0 means never stored. A
 * change names the revision it is based on; when the data changed meanwhile the server answers
 * `CONFLICT` with `details.currentRevision`, and the client reloads and reapplies.
 */
export const RevisionSchema = z.int().nonnegative();

/** `GET /me/settings` and the result of a change. */
export const UserSettingsResponseSchema = z.strictObject({
  revision: RevisionSchema,
  settings: UserSettingsSchema,
});

/** `PATCH /me/settings`: any subset of settings, based on `revision`; unknown keys are rejected. */
export const UserSettingsPatchSchema = z.strictObject({
  revision: RevisionSchema,
  patch: UserSettingsSchema.partial().strict(),
});

export const TabSetSchema = z.object({
  id: IdSchema,
  name: z.string().min(1).max(200),
  panels: z.tuple([z.array(VfsPathSchema), z.array(VfsPathSchema)]),
  updatedAt: TimestampSchema,
  revision: RevisionSchema,
});

/** `PUT /me/tab-sets/:id`: without `revision` it creates the set; with it, it replaces that revision. */
export const SaveTabSetRequestSchema = z.strictObject({
  name: TabSetSchema.shape.name,
  panels: TabSetSchema.shape.panels,
  revision: RevisionSchema.optional(),
});

export type UserDto = z.infer<typeof UserSchema>;
export type UserSettingsDto = z.infer<typeof UserSettingsSchema>;
export type TabSetDto = z.infer<typeof TabSetSchema>;
