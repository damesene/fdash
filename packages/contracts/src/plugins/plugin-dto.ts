import { z } from "zod";
import { ErrorBodySchema, VfsPathSchema } from "../common.ts";
import { JobSchema } from "../jobs.ts";
import { MAX_PLAN_SOURCES, PlanSchema } from "../plans.ts";
import { PLUGIN_ID_PATTERN } from "./manifest-contributions.ts";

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
});

/** A command category the plugin declares (manifest `contributes.categories`). */
export const PluginCategorySchema = z.object({
  id: z.string().regex(PLUGIN_ID_PATTERN),
  title: z.string().min(1),
  iconSvg: PluginIconSvgSchema.optional(),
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
  pending: PluginPendingChangeSchema.optional(),
  /** Applying the pending change at the last start failed. */
  pendingError: ErrorBodySchema.optional(),
  /** Commands the plugin contributes; shown only while it is `enabled`. */
  commands: z.array(PluginCommandSchema),
  /** Command categories it declares (owner decision 2026-12-21); absent when it declares none. */
  categories: z.array(PluginCategorySchema).optional(),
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

/** `:id` of plugin routes. */
export const PluginIdParams = z.object({ id: z.string().regex(PLUGIN_ID_PATTERN) });

/** `:id` and `:commandId` of `POST /plugins/:id/commands/:commandId`. */
export const PluginCommandParams = z.object({
  id: z.string().regex(PLUGIN_ID_PATTERN),
  commandId: z.string().min(1).max(130),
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
]);

export type PluginPendingChangeDto = z.infer<typeof PluginPendingChangeSchema>;
export type PluginDto = z.infer<typeof PluginSchema>;
export type PluginCommandDto = z.infer<typeof PluginCommandSchema>;
export type PluginCategoryDto = z.infer<typeof PluginCategorySchema>;
export type InvokePluginCommandRequestDto = z.infer<typeof InvokePluginCommandRequestSchema>;
export type PluginCommandResultDto = z.infer<typeof PluginCommandResultSchema>;
