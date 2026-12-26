import { z } from "zod";
import { ErrorBodySchema, IdSchema, TimestampSchema, VfsPathSchema, VfsPathTextSchema } from "../common.ts";
import { JobSchema } from "../jobs.ts";
import { MAX_PLAN_SOURCES, PlanSchema } from "../plans.ts";
import { ScreenMessageSchema, ScreenOpeningSchema } from "../screens/screen-message.ts";
import { PLUGIN_ID_PATTERN } from "./manifest-contributions.ts";
import { FormSchemaSchema } from "./manifest-forms.ts";
import { PageDataKeySchema } from "./page-data.ts";
import { FormValuesSchema } from "./plugin-settings-dto.ts";

/**
 * Plugins as `GET /plugins` returns them (brief 9), including changes staged for the next start
 * (brief 8.4). The UI shows "Installs after restart", "Removed after restart" or "Updates to <version>
 * after restart" from `pending`.
 */
export const PluginPendingChangeSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("install"), version: z.string().min(1) }),
  z.object({ kind: z.literal("upgrade"), version: z.string().min(1) }),
  z.object({ kind: z.literal("remove") }),
]);

/**
 * `enabled`: shown and started on first use; `disabled`: by the owner; `autoDisabled`: by the core
 * after repeated crashes (enable to try again); `failed`: cannot run on this fdash (`reason` says
 * why), only another version helps.
 */
export const PluginStatusSchema = z.enum(["enabled", "disabled", "autoDisabled", "failed"]);

/**
 * A command a plugin contributes (manifest `contributes.commands`, brief 8.6), for menus, the palette
 * and the keymap. `keys` are recommendations; the keymap applies them only when the chord is free.
 */
/** A plugin's command icon: SVG markup the core sanitised (ADR-0026), drawn as a CSS mask. */
const PluginIconSvgSchema = z.string().min(1).max(8192);

export const PluginCommandSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  placements: z.array(z.enum(["contextMenu", "toolbar", "actionDialog", "palette"])),
  when: z.string().optional(),
  keys: z.array(z.string()),
  iconSvg: PluginIconSvgSchema.optional(),
  /** Titles and icons by state (ADR-0025); absent when the command has none. */
  variants: z
    .array(
      z.object({
        when: z.string().min(1),
        title: z.string().min(1).optional(),
        iconSvg: PluginIconSvgSchema.optional(),
      }),
    )
    .optional(),
  /** The menu category it is listed in (owner decision 2026-12-21); absent when it has none. */
  category: z.string().regex(PLUGIN_ID_PATTERN).optional(),
  /** The id of the page it opens in a tab; such a command is never sent to the core. */
  page: z.string().min(1).optional(),
});

/** A command category the plugin declares (manifest `contributes.categories`). */
export const PluginCategorySchema = z.object({
  id: z.string().regex(PLUGIN_ID_PATTERN),
  title: z.string().min(1),
  iconSvg: PluginIconSvgSchema.optional(),
});

/** File extensions and MIME types as manifests declare them (lower case, `.tar.gz`, `image/*`). */
const ExtensionListSchema = z.array(z.string().regex(/^(?:\.[a-z0-9]+)+$/));
const MimeTypeListSchema = z.array(z.string().min(3).max(255));

/**
 * A viewer page the plugin contributes (brief 8.7, M5 L5): shown in a sandboxed iframe for the
 * files it matches by file type id, extension or MIME type. `page` is a file of the plugin's,
 * loaded through `CoreClient.pluginAssetUrl`.
 */
export const PluginViewerSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  page: z.string().min(1),
  fileTypes: z.array(z.string().regex(PLUGIN_ID_PATTERN)),
  extensions: ExtensionListSchema,
  mimeTypes: MimeTypeListSchema,
  /** The page works on touch layouts (`mobile` in the manifest). */
  mobile: z.boolean(),
});

/** A page of the plugin's own, shown in a tab when a command names it (ADR-0038). */
export const PluginPageSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  page: z.string().min(1),
  /** The page works on touch layouts (`mobile` in the manifest). */
  mobile: z.boolean(),
});

/** A file type with its icon (OQ-7): sanitised SVG markup drawn as a CSS mask, never as markup. */
export const PluginFileTypeSchema = z.object({
  id: z.string().regex(PLUGIN_ID_PATTERN),
  title: z.string().min(1),
  extensions: ExtensionListSchema,
  mimeTypes: MimeTypeListSchema,
  iconSvg: PluginIconSvgSchema,
  badge: z.string().min(1).max(4).optional(),
  /**
   * Content rules (API 5.3.0, ADR-0034): magic bytes (`offset`, lower-case `hex`, all must match)
   * or the core's text test, each with its priority; absent when the type declares none. The core
   * evaluates them (`POST /fs/hints`); the client shows them on the File types page.
   */
  content: z
    .array(
      z.object({
        priority: z.int().min(0).max(100),
        magic: z.array(z.object({ offset: z.int().nonnegative(), hex: z.string().min(2) })).optional(),
        text: z.boolean().optional(),
      }),
    )
    .optional(),
});

/** The rendition role of a plugin (API 5.3.0, ADR-0034): the files it makes renditions of. */
export const PluginRenditionSchema = z.object({
  id: z.string().min(1),
  fileTypes: z.array(z.string().regex(PLUGIN_ID_PATTERN)),
  extensions: ExtensionListSchema,
});

/**
 * A download format the plugin offers (ADR-0033, API 4.3.0): its operation with the `download`
 * role, the label "Download as…" shows, the extension of the file name and its MIME type.
 */
export const PluginDownloadSchema = z.object({
  operationId: z.string().min(1),
  label: z.string().min(1),
  extension: z.string().regex(/^(?:\.[a-z0-9]+)+$/),
  mime: z.string().min(3).max(255),
});

/**
 * A VFS provider the plugin contributes (API 5.3.0, m6-plan item 17): enough for a client to know
 * that a file no provider names by extension never opens as a folder on Enter, so it opens the
 * file without asking `GET /mounts/providers` first. Signatures stay on the server.
 */
export const PluginVfsProviderSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  extensions: ExtensionListSchema,
});

/** A column a plugin computes (`POST /plugins/:id/columns/:columnId`); `date` values are epoch ms. */
export const PluginColumnSchema = z.object({
  id: z.string().min(1).max(130),
  title: z.string().max(200),
  type: z.enum(["text", "number", "date", "badge"]),
});

export const PluginSchema = z.object({
  id: z.string().min(1),
  /** From the manifest; the id when the manifest could not be read. */
  name: z.string().min(1),
  description: z.string().optional(),
  version: z.string().min(1),
  source: z.enum(["builtin", "installed"]),
  status: PluginStatusSchema,
  /** Why the plugin is not enabled, for the owner. */
  reason: z.string().optional(),
  /** What the plugin may do (brief 8.8), shown before it is installed and in the list. */
  permissions: z.object({ fs: z.enum(["none", "read"]), network: z.array(z.string()) }),
  /** The plugin repository it was installed from (API 6.2, ADR-0047); absent for an uploaded package. */
  repository: z.string().min(1).optional(),
  pending: PluginPendingChangeSchema.optional(),
  /** Applying the pending change at the last start failed. */
  pendingError: ErrorBodySchema.optional(),
  /** Commands the plugin contributes; shown only while it is `enabled`. */
  commands: z.array(PluginCommandSchema),
  /** Command categories it declares (owner decision 2026-12-21); absent when it declares none. */
  categories: z.array(PluginCategorySchema).optional(),
  /** Viewer pages (API 4.1.0, M5 L5); absent when it contributes none. */
  viewers: z.array(PluginViewerSchema).optional(),
  /** Pages for tabs of their own (ADR-0038); absent when it contributes none. */
  pages: z.array(PluginPageSchema).optional(),
  /** Screens fdash draws in tabs of their own (API 6.3, ADR-0050); absent when it contributes none. */
  screens: z.array(z.object({ id: z.string().min(1), title: z.string().min(1) })).optional(),
  /** File types with icons (API 4.1.0, OQ-7); absent when it contributes none. */
  fileTypes: z.array(PluginFileTypeSchema).optional(),
  /** Download formats (API 4.3.0, ADR-0033); absent when it offers none. */
  downloads: z.array(PluginDownloadSchema).optional(),
  /** The plugin has settings the owner edits (API 5.1.0, `GET /plugins/:id/settings`). */
  hasSettings: z.boolean().optional(),
  /** Columns of the details list it computes (API 5.1.0); absent when it contributes none. */
  columns: z.array(PluginColumnSchema).optional(),
  /** VFS providers it contributes (API 5.3.0); absent when it contributes none. */
  vfsProviders: z.array(PluginVfsProviderSchema).optional(),
  /** Renditions it makes (API 5.3.0, ADR-0034); absent when it has no rendition role. */
  renditions: z.array(PluginRenditionSchema).optional(),
  /**
   * Capabilities its manifest requires or uses (ADR-0020, API 5.5.0); absent when none. The web
   * app reads the frame capabilities of its pages here (`frame.renditions`: fdash fetches a
   * viewer's rendition while the page loads).
   */
  capabilities: z.array(z.string().min(1)).optional(),
});

export const ListPluginsResponseSchema = z.object({
  plugins: z.array(PluginSchema),
  restartRequired: z.boolean(),
});

/** Answer of staging an install, upgrade or removal: v1 always reports `afterRestart`. */
export const PluginChangeResponseSchema = z.object({
  plugin: PluginSchema,
  effective: z.enum(["afterRestart", "now"]),
});

/** A staging token of an uploaded plugin package (OQ-4): random, URL-safe. */
const StagingTokenSchema = z.string().regex(/^[A-Za-z0-9_-]{16,64}$/);

/**
 * `POST /plugins` (OQ-4, API 4.2.0): the package was unpacked and checked but nothing is installed
 * yet. The client shows the requested permissions and the trust statement (brief 8.8); the owner
 * confirms with `POST /plugins/staged/:token/confirm` before `expiresAt`, or the staged package is
 * discarded.
 */
export const StagedPluginSchema = z.object({
  token: StagingTokenSchema,
  plugin: z.object({
    id: z.string().regex(PLUGIN_ID_PATTERN),
    name: z.string().min(1),
    description: z.string().optional(),
    version: z.string().min(1),
    permissions: PluginSchema.shape.permissions,
  }),
  /** The installed version this package replaces at the next start; absent for a new plugin. */
  upgradeFrom: z.string().min(1).optional(),
  /** Set when that version is newer: data it wrote may be unreadable for this one (API 6.2). */
  downgrade: z.boolean().optional(),
  /**
   * Set when fdash knows a plugin of this id from another source (ADR-0047, API 6.2): its settings and data are
   * deleted with the installation unless `keepData` is confirmed.
   */
  otherSource: z.boolean().optional(),
  expiresAt: TimestampSchema,
});

/** `POST /plugins?name=`: the uploaded file's name; the body is the package's raw bytes. */
export const InstallPluginQuery = z.object({ name: z.string().min(1).max(255) });

/** `:token` of `POST /plugins/staged/:token/confirm`. */
export const StagedPluginParams = z.object({ token: StagingTokenSchema });

/**
 * `POST /plugins/staged/:token/confirm?keepData=true` (API 6.2) keeps the settings and data of a plugin of the same
 * id from another source (`otherSource`). Without another source they always stay.
 */
export const ConfirmPluginInstallQuery = z.object({ keepData: z.enum(["true", "false"]).optional() });

/** `DELETE /plugins/:id?deleteData=true` also deletes the plugin's settings and stored data. */
export const RemovePluginQuery = z.object({ deleteData: z.enum(["true", "false"]).optional() });

/** `:id` of plugin routes. */
export const PluginIdParams = z.object({ id: z.string().regex(PLUGIN_ID_PATTERN) });

/**
 * `:id`, `:version` and the file (`*`) of `GET /plugins/:id/:version/assets/*`: a file of a plugin
 * page, relative to the plugin folder (`/`-separated, no `..`, no leading `/`).
 */
export const PluginAssetParams = z.object({
  id: z.string().regex(PLUGIN_ID_PATTERN),
  version: z.string().regex(/^[0-9A-Za-z.+-]{1,64}$/),
  "*": z
    .string()
    .min(1)
    .max(1024)
    .regex(/^(?!\/)(?!.*(?:^|\/)\.\.?(?:\/|$))[A-Za-z0-9._/-]+$/),
});

/** Most seconds a capability URL for file content stays valid (brief 8.7, C-33). */
export const MAX_FILE_URL_SECONDS = 3600;

/**
 * `GET /plugins/:id/file-url`: a capability for reading one file, for a plugin page that the
 * manifest grants `permissions.fs` (brief 8.7). The client turns the token into a URL
 * (`CoreClient.pluginFileUrl`).
 */
export const PluginFileUrlQuery = z.object({ path: VfsPathTextSchema });
export const PluginFileUrlResponseSchema = z.object({
  token: z
    .string()
    .regex(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/)
    .max(65_536),
  expiresInSeconds: z.int().positive().max(MAX_FILE_URL_SECONDS),
});

/**
 * `GET /fs/cap?token=`: in the query, because the token carries the path and can be longer than
 * a path parameter may be.
 */
export const CapabilityQuery = z.object({
  token: PluginFileUrlResponseSchema.shape.token,
});

/** `:id` and `:commandId` of `POST /plugins/:id/commands/:commandId`. */
export const PluginCommandParams = z.object({
  id: z.string().regex(PLUGIN_ID_PATTERN),
  commandId: z.string().min(1).max(130),
});

/** `:id` and `:taskId` of `POST /plugins/:id/tasks/:taskId`. */
export const PluginTaskParams = z.object({
  id: z.string().regex(PLUGIN_ID_PATTERN),
  taskId: z.string().min(1).max(130),
});

/** `:id` and `:screenId` of `/plugins/:id/screens/:screenId`. */
export const PluginScreenParams = z.object({
  id: z.string().regex(PLUGIN_ID_PATTERN),
  screenId: z.string().min(1).max(130),
});

/** `session` is a new id by the client, so that it knows the first events, which may come before the response. */
export const OpenPluginScreenRequestSchema = z.object({ session: IdSchema, opening: ScreenOpeningSchema });

export const SendScreenMessagesRequestSchema = z.object({
  session: IdSchema,
  /** Those with a number the core had already are left out, so a request may be repeated. */
  messages: z.array(ScreenMessageSchema).max(500),
});

export const ClosePluginScreenQuery = z.object({ session: IdSchema });

/** What a page's task gets, checked by the plugin alone, and what its job is called. */
export const StartPluginTaskRequestSchema = z.object({
  input: z.json(),
  /** Absent: the job is named after the plugin. */
  title: z.string().min(1).max(200).optional(),
});

/** `?key=` of an entry of a plugin's store, as its pages reach it. */
export const PluginDataKeyQuery = z.object({ key: PageDataKeySchema });

/** `value` is absent when there is no such entry. */
export const PluginDataEntrySchema = z.object({ value: z.json().optional() });

export const SetPluginDataRequestSchema = z.object({ key: PageDataKeySchema, value: z.json() });

/** Every key without `prefix`. */
export const PluginDataKeysQuery = z.object({ prefix: z.string().max(256).optional() });
export const PluginDataKeysSchema = z.object({ keys: z.array(z.string()) });

export const PluginColumnParams = z.object({
  id: z.string().regex(PLUGIN_ID_PATTERN),
  columnId: z.string().min(1).max(130),
});

/** The most entries one column request asks for. */
export const MAX_PLUGIN_COLUMN_BATCH = 200;

/** The entries of the details list whose column values the client shows. */
export const PluginColumnRequestSchema = z.object({
  paths: z.array(VfsPathSchema).max(MAX_PLUGIN_COLUMN_BATCH),
});

/** One value per requested entry, in order; `null` for none. */
export const PluginColumnResponseSchema = z.object({
  values: z.array(z.union([z.string(), z.number(), z.null()])),
});

export const PluginFormParams = z.object({
  id: z.string().regex(PLUGIN_ID_PATTERN),
  formId: z.string().min(1).max(64),
});

/**
 * Where a plugin command was invoked (brief 8.5): the selection, the folder of the active panel
 * (absent in the roots overview), the layout and the pointer.
 */
export const InvokePluginCommandRequestSchema = z.object({
  selection: z.array(VfsPathSchema).max(MAX_PLAN_SOURCES),
  cwd: VfsPathSchema.optional(),
  layout: z.string().min(1).max(32),
  pointer: z.string().min(1).max(32),
});

/**
 * What the client does after a plugin command (brief 8.5 actions, resolved by the core): nothing,
 * show a message, follow a started task job, preview a plugin plan (always confirmed by the user,
 * then submitted with `POST /jobs`), or open a folder.
 */
export const PluginCommandResultSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("none") }),
  z.object({
    type: z.literal("message"),
    level: z.enum(["info", "warning", "error"]),
    text: z.string().max(4_000),
  }),
  z.object({ type: z.literal("task"), job: JobSchema }),
  z.object({ type: z.literal("plan"), plan: PlanSchema }),
  z.object({ type: z.literal("openPath"), path: VfsPathSchema }),
  /** A job that waits for Start was created (API 1.2, ADR-0027); it shows on the jobs bar. */
  z.object({ type: z.literal("draft"), job: JobSchema }),
  /**
   * A form to show (API 5.1.0, brief 8.6): its answer goes to `POST /plugins/:id/forms/:formId`,
   * closing it unanswered to `DELETE` there. `values` are the initial values.
   */
  z.object({
    type: z.literal("form"),
    form: z.object({
      id: z.string().min(1).max(64),
      title: z.string().max(200),
      schema: FormSchemaSchema,
      values: FormValuesSchema,
    }),
  }),
]);

/** The answer to a plugin form; the core checks it against the form's schema. */
export const PluginFormAnswerSchema = z.object({ values: FormValuesSchema });

export type PluginPendingChangeDto = z.infer<typeof PluginPendingChangeSchema>;
export type PluginDto = z.infer<typeof PluginSchema>;
export type StagedPluginDto = z.infer<typeof StagedPluginSchema>;
export type PluginChangeResponseDto = z.infer<typeof PluginChangeResponseSchema>;
export type PluginCommandDto = z.infer<typeof PluginCommandSchema>;
export type PluginCategoryDto = z.infer<typeof PluginCategorySchema>;
export type PluginViewerDto = z.infer<typeof PluginViewerSchema>;
export type PluginPageDto = z.infer<typeof PluginPageSchema>;
export type PluginFileTypeDto = z.infer<typeof PluginFileTypeSchema>;
export type PluginRenditionDto = z.infer<typeof PluginRenditionSchema>;
export type PluginDownloadDto = z.infer<typeof PluginDownloadSchema>;
export type InvokePluginCommandRequestDto = z.infer<typeof InvokePluginCommandRequestSchema>;
export type PluginCommandResultDto = z.infer<typeof PluginCommandResultSchema>;
export type PluginFormAnswerDto = z.infer<typeof PluginFormAnswerSchema>;
export type PluginColumnDto = z.infer<typeof PluginColumnSchema>;
export type PluginColumnResponseDto = z.infer<typeof PluginColumnResponseSchema>;
