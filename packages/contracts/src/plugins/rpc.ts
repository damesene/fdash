import { z } from "zod";
import { PluginCallerSchema } from "./handshake.ts";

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
  /** Who the call acts for (D3); `kv.*` with scope `user` uses it. */
  caller: PluginCallerSchema,
  args: z.json().optional(),
});

/**
 * Methods the plugin manager calls on a host. `vfs.*` browse a mounted archive: `vfs.open`
 * `{ mountId, providerId, sourceName, sourceSize }`, `vfs.list` / `vfs.stat` `{ mountId, path }`,
 * `vfs.read` `{ mountId, path, offset?, length? }` → `{ streamId }`, `vfs.close` `{ mountId }`.
 * File content never travels in JSON: `vfs.read` answers with the id of a binary stream on the
 * `MessageTransport`, and the bytes follow there unencoded (ADR-0014).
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
 * Methods a host calls on the server. `source.read` `{ mountId, offset, length }` → `{ streamId }`:
 * the bytes of the mount's source file arrive on a binary stream (served through the source root's
 * provider). `kv.get` / `kv.set` / `kv.delete` / `kv.list` take `{ scope, key, value? }`
 * (`PluginKvScopeSchema`); the caller of the current call decides the `user` scope.
 */
export const PLUGIN_SERVER_METHODS = ["source.read", "kv.get", "kv.set", "kv.delete", "kv.list"] as const;

export type JsonRpcRequest = z.infer<typeof JsonRpcRequestSchema>;
export type JsonRpcResponse = z.infer<typeof JsonRpcResponseSchema>;
export type PluginHostCallParams = z.infer<typeof PluginHostCallParamsSchema>;
