import { z } from "zod";
import { ErrorBodySchema } from "../common.ts";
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

export type PluginPendingChangeDto = z.infer<typeof PluginPendingChangeSchema>;
export type PluginDto = z.infer<typeof PluginSchema>;
