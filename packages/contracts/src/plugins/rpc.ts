import { z } from "zod";

/**
 * DRAFT for M5: JSON-RPC 2.0 envelopes between the plugin manager and plugin host processes.
 */

const JsonRpcIdSchema = z.union([z.int(), z.string()]);

export const JsonRpcRequestSchema = z.object({
  jsonrpc: z.literal("2.0"),
  id: JsonRpcIdSchema,
  method: z.string().min(1),
  params: z.unknown().optional(),
});

export const JsonRpcResponseSchema = z.union([
  z.object({ jsonrpc: z.literal("2.0"), id: JsonRpcIdSchema, result: z.unknown() }),
  z.object({
    jsonrpc: z.literal("2.0"),
    id: JsonRpcIdSchema.nullable(),
    error: z.object({ code: z.int(), message: z.string(), data: z.unknown().optional() }),
  }),
]);

/**
 * Parameters of every call from the server to a host. `pluginId` names the target plugin, so one host
 * process may serve several plugins (ADR-0011).
 */
export const PluginHostCallParamsSchema = z.object({
  pluginId: z.string().min(1),
  args: z.unknown().optional(),
});

/**
 * Methods the plugin manager calls on a host. `vfs.*` browse a mounted archive: `vfs.open`
 * `{ mountId, providerId, sourceName, sourceSize }`, `vfs.list` / `vfs.stat` `{ mountId, path }`,
 * `vfs.read` `{ mountId, path, offset, length }` (base64, at most 1 MiB), `vfs.close` `{ mountId }`.
 */
export const PLUGIN_HOST_METHODS = [
  "activate",
  "deactivate",
  "invokeCommand",
  "computeColumn",
  "validateSettings",
  "vfs.open",
  "vfs.list",
  "vfs.stat",
  "vfs.read",
  "vfs.close",
] as const;

/**
 * Methods a host calls on the server. `source.read` `{ mountId, offset, length }` returns base64
 * bytes of the mount's source file (served through the source root's provider).
 */
export const PLUGIN_SERVER_METHODS = ["source.read"] as const;

export type JsonRpcRequest = z.infer<typeof JsonRpcRequestSchema>;
export type JsonRpcResponse = z.infer<typeof JsonRpcResponseSchema>;
export type PluginHostCallParams = z.infer<typeof PluginHostCallParamsSchema>;
