import { z } from "zod";
import { ConflictPolicySchema, IdSchema, TimestampSchema, VfsPathStringSchema } from "./common.ts";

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
  homeFolder: VfsPathStringSchema.optional(),
});

/** `PATCH /me/settings`: any subset; unknown keys are rejected. */
export const UserSettingsPatchSchema = UserSettingsSchema.partial().strict();

export const TabSetSchema = z.object({
  id: IdSchema,
  name: z.string().min(1).max(200),
  panels: z.tuple([z.array(VfsPathStringSchema), z.array(VfsPathStringSchema)]),
  updatedAt: TimestampSchema,
});

export const SaveTabSetRequestSchema = TabSetSchema.pick({ name: true, panels: true });

export type UserDto = z.infer<typeof UserSchema>;
export type UserSettingsDto = z.infer<typeof UserSettingsSchema>;
export type TabSetDto = z.infer<typeof TabSetSchema>;
