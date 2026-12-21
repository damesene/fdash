import { ListPluginsResponseSchema, PluginIdParams, PluginSchema } from "../plugins/plugin-dto.ts";
import type { RouteContract } from "./route.ts";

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
} as const satisfies Record<string, RouteContract>;
