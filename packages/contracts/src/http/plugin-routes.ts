import {
  InvokePluginCommandRequestSchema,
  ListPluginsResponseSchema,
  PluginCommandParams,
  PluginCommandResultSchema,
  PluginIdParams,
  PluginSchema,
} from "../plugins/plugin-dto.ts";
import { LARGE_BODY_LIMIT_BYTES, type RouteContract } from "./route.ts";

/**
 * Plugin management (brief 9, part of `routes`). Enabling and disabling take effect at once (brief
 * 8.4), are idempotent by nature (enabling an enabled plugin changes nothing) and answer the plugin
 * as it is afterwards; `plugins.changed` tells every client to reload the list.
 */
export const pluginRoutes = {
  listPlugins: { method: "GET", path: "/plugins", response: ListPluginsResponseSchema, mutating: false },
  enablePlugin: {
    method: "POST",
    path: "/plugins/:id/enable",
    params: PluginIdParams,
    response: PluginSchema,
    mutating: true,
  },
  disablePlugin: {
    method: "POST",
    path: "/plugins/:id/disable",
    params: PluginIdParams,
    response: PluginSchema,
    mutating: true,
  },
  /**
   * Runs a plugin command (brief 9) and resolves its action: a task starts a job, a plan is
   * validated and stored for the preview. Not idempotent by nature: a repeat with the same
   * `Idempotency-Key` returns the first outcome (ADR-0017).
   */
  invokePluginCommand: {
    method: "POST",
    path: "/plugins/:id/commands/:commandId",
    params: PluginCommandParams,
    body: InvokePluginCommandRequestSchema,
    response: PluginCommandResultSchema,
    mutating: true,
    bodyLimitBytes: LARGE_BODY_LIMIT_BYTES,
  },
} as const satisfies Record<string, RouteContract>;
