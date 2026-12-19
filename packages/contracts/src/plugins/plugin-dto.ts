import { z } from "zod";
import { ErrorBodySchema } from "../common.ts";

/**
 * DRAFT for M5: plugins as `GET /plugins` returns them, including changes staged for the next start
 * (brief 8.4). The UI shows "Installs after restart", "Removed after restart" or "Updates to <version>
 * after restart" from `pending`.
 */
export const PluginPendingChangeSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("install"), version: z.string().min(1) }),
  z.object({ kind: z.literal("upgrade"), version: z.string().min(1) }),
  z.object({ kind: z.literal("remove") }),
]);

export const PluginSchema = z.object({
  id: z.string().min(1),
  version: z.string().min(1),
  source: z.enum(["builtin", "installed"]),
  enabled: z.boolean(),
  disabledReason: z.string().optional(),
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

export type PluginPendingChangeDto = z.infer<typeof PluginPendingChangeSchema>;
export type PluginDto = z.infer<typeof PluginSchema>;
