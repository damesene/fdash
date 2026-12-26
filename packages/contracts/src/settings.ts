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

/** The name of a module's setting on the wire: `<module>.<name>`. */
const ModuleSettingKeySchema = z.string().regex(/^[a-z][a-z0-9-]{0,63}\.[A-Za-z][A-Za-z0-9]{0,63}$/);
const ModuleSettingValueSchema = z.union([z.boolean(), z.number(), z.string().max(1_000)]);

/**
 * The personal settings: the values the app offers. What is true for a value here is true for that of every
 * set (ADR-0053). A default is in {@link APP_SETTINGS_DEFAULTS}.
 */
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
  /** One panel, two panels, or what fits the window (API 6.3.0, as all that follow; before in the browser). */
  layout: z.enum(["auto", "single", "dual"]),
  /** Which input the controls are made for; `auto` asks the device. */
  input: z.enum(["auto", "touch", "mouse"]),
  /** Room the touch UI takes. */
  density: z.enum(["compact", "comfortable"]),
  mouseSelection: z.enum(["totalCommander", "standard"]),
  /** What the right button does with the selection of Total Commander. */
  rightButton: z.enum(["marks", "menu"]),
  /** Where a tab starts that was made by swiping past the last one. */
  newTabStart: z.enum(["currentFolder", "homeRoot"]),
  /** What dropping with a finger does. */
  touchDrop: z.enum(["ask", "copy", "move"]),
  /** The settings of feature modules (`MODULE_SETTINGS`); every declared one is in an answer. */
  modules: z.record(ModuleSettingKeySchema, ModuleSettingValueSchema),
});

/**
 * What differs from Everywhere in a set. `keymap` and `defaultViewers` have only the commands and extensions
 * that differ, `modules` only the settings that do; any other value stands for the whole one of Everywhere.
 */
export const UserSettingsSetSchema = UserSettingsSchema.partial();

/**
 * User data carries a revision (D2): it grows by one on every change, 0 means never stored. A
 * change names the revision it is based on in `If-Match` (`RouteContract.revision`); when the data
 * changed meanwhile the server answers `CONFLICT` with `details.currentRevision`, and the client
 * reloads and reapplies. Responses carry the revision in the body and as `ETag`.
 */
export const RevisionSchema = z.int().nonnegative();

/** `GET /me/settings` and the result of a change. */
export const UserSettingsResponseSchema = z.object({
  /** Counts the changes of all sets together. */
  revision: RevisionSchema,
  /** Everywhere: every value, the default where none was chosen. */
  settings: UserSettingsSchema,
  /** API 6.3.0 (ADR-0053). */
  sets: z.object({ phone: UserSettingsSetSchema }),
});

/**
 * `PATCH /me/settings` with `If-Match`: any subset of settings; unknown keys are rejected.
 * `null` puts a setting back (API 6.3.0, for `homeFolder` since 5.2.0): to the default, or in a set
 * (`SettingsSetQuery`) to Everywhere. A value replaces the stored one as a whole, `keymap` and `defaultViewers`
 * too; of `modules` only the named settings change.
 */
export const UserSettingsPatchSchema = z.strictObject({
  ...orNull(UserSettingsSchema.shape),
  modules: z.record(ModuleSettingKeySchema, ModuleSettingValueSchema.nullable()).optional(),
});

/** Every field of a shape may be missing or `null`. */
function orNull<S extends z.ZodRawShape>(shape: S) {
  type OrNull = { [K in keyof S]: z.ZodOptional<z.ZodNullable<Bare<S[K]>>> };
  const fields = Object.entries(shape).map(([key, schema]) => [
    key,
    z.nullable(schema instanceof z.ZodOptional ? schema.unwrap() : schema).optional(),
  ]);
  return Object.fromEntries(fields) as OrNull;
}

type Bare<S> = S extends z.ZodOptional<infer T extends z.core.SomeType> ? T : S;

/** Most tabs per panel (the workspace's limit, also of a saved tab set). */
export const MAX_TABS_PER_PANEL = 50;

export type UserDto = z.infer<typeof UserSchema>;
export type MeResponseDto = z.infer<typeof MeResponseSchema>;
export type UserSettingsDto = z.infer<typeof UserSettingsSchema>;
export type UserSettingsSetDto = z.infer<typeof UserSettingsSetSchema>;
export type ActionBarOrderDto = z.infer<typeof ActionBarOrderSchema>;

/** The app's settings of a user who never changed any; with those of modules: `USER_SETTINGS_DEFAULTS`. */
export const APP_SETTINGS_DEFAULTS: Omit<UserSettingsDto, "modules"> = {
  theme: "system",
  dateFormat: "locale",
  sizeFormat: "binary",
  keymap: {},
  defaultConflictPolicy: "ask",
  newTabLocation: "home",
  defaultViewMode: "details",
  defaultSort: { key: "name", dir: "asc" },
  showHidden: false,
  actionBar: { browsing: [], selection: [] },
  defaultViewers: {},
  layout: "auto",
  input: "auto",
  density: "compact",
  mouseSelection: "totalCommander",
  rightButton: "marks",
  newTabStart: "currentFolder",
  touchDrop: "ask",
};
