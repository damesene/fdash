import {
  CapabilityQuery,
  InvokePluginCommandRequestSchema,
  ListPluginsResponseSchema,
  PluginAssetParams,
  PluginCommandParams,
  PluginCommandResultSchema,
  PluginFileUrlQuery,
  PluginFileUrlResponseSchema,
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
  /**
   * A file of an enabled plugin's pages (brief 8.7, 14.1 item 6; API 2.4.0): only below the folder
   * of a declared page or in `assets/`, only for the plugin's current version. Served with the
   * sandbox CSP, `Access-Control-Allow-Origin: *` (the page has an opaque origin) and immutable
   * caching. Clients never build this URL themselves: `CoreClient.pluginAssetUrl`.
   */
  pluginAsset: {
    method: "GET",
    path: "/plugins/:id/:version/assets/*",
    params: PluginAssetParams,
    response: null,
    mutating: false,
    streaming: "response",
  },
  /**
   * A capability for reading one file through `GET /fs/cap?token=` (brief 8.7 `file.url`, C-33;
   * API 2.4.0): for an enabled plugin whose manifest grants `permissions.fs: "read"`, a file the
   * caller may read. Nothing is stored: the token is signed and expires.
   */
  pluginFileUrl: {
    method: "GET",
    path: "/plugins/:id/file-url",
    params: PluginIdParams,
    query: PluginFileUrlQuery,
    response: PluginFileUrlResponseSchema,
    mutating: false,
  },
  /**
   * File content by capability (brief 8.7, C-33; API 2.4.0): no identity and no cookies, the token
   * names the file, the user and the plugin. `Range` support, `Access-Control-Allow-Origin: *`, the
   * sandbox CSP and `nosniff`; `PERMISSION_DENIED` once the token expired or its plugin was
   * disabled.
   */
  capabilityContent: {
    method: "GET",
    path: "/fs/cap",
    query: CapabilityQuery,
    response: null,
    mutating: false,
    streaming: "response",
    identity: "none",
  },
} as const satisfies Record<string, RouteContract>;
