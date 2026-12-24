import { z } from "zod";

/**
 * Envelope of the plugin runtime messages on a `MessageTransport` (ADR-0014, ADR-0023): JSON-RPC
 * 2.0 with named parameters, in both directions (the host calls the plugin's guest interfaces, the
 * plugin calls the host interfaces). Methods, parameters and results come from the WIT
 * (`pluginRuntime.GUEST_METHODS`, `pluginRuntime.HOST_METHODS`); a receiver reads a message in two
 * steps, this envelope first and then the method's own schemas, and answers an invalid one with an
 * error instead of dropping the link. File content never travels here: a message names a binary
 * stream and the bytes follow on it.
 *
 * - request `{ jsonrpc, id, method, params }`; response `{ jsonrpc, id, result }` (`null` for
 *   `result<_, plugin-error>`) or `{ jsonrpc, id, error }`;
 * - notification `{ jsonrpc, method, params }`: a WIT function without a result (`log.write`,
 *   `job.progress`, `events.deliver`) or one of the transport notifications below.
 *
 * Ids are numbers chosen by the sender, unique among its requests in flight; the id of a request
 * from the host is the `call-id` the plugin passes to host functions acting for that call.
 */

/** The id of a request; also the WIT `call-id` of a call from the host. */
export const PluginRpcIdSchema = z.int().min(0).max(4_294_967_295);

const METHOD = z.string().min(1).max(128);

export const PluginRpcRequestSchema = z.object({
  jsonrpc: z.literal("2.0"),
  id: PluginRpcIdSchema,
  method: METHOD,
  params: z.record(z.string(), z.json()),
});

export const PluginRpcNotificationSchema = z.object({
  jsonrpc: z.literal("2.0"),
  method: METHOD,
  params: z.record(z.string(), z.json()),
});

export const PluginRpcSuccessSchema = z.object({
  jsonrpc: z.literal("2.0"),
  id: PluginRpcIdSchema,
  result: z.json(),
});

/** JSON-RPC error codes used by the runtime; `pluginError` carries a WIT `plugin-error` in `data`. */
export const PLUGIN_RPC_ERRORS = {
  parseError: -32700,
  invalidRequest: -32600,
  methodNotFound: -32601,
  invalidParams: -32602,
  internalError: -32603,
  /** An expected failure: `data` is the `plugin-error` record (`pluginRuntime.PluginErrorSchema`). */
  pluginError: -32000,
  /** The request was cancelled with `$/cancel`. */
  cancelled: -32800,
} as const;

export const PluginRpcFailureSchema = z.object({
  jsonrpc: z.literal("2.0"),
  /** `null` when the request's id could not be read. */
  id: PluginRpcIdSchema.nullable(),
  error: z.object({ code: z.int(), message: z.string(), data: z.json().optional() }),
});

export const PluginRpcMessageSchema = z.union([
  PluginRpcRequestSchema,
  PluginRpcNotificationSchema,
  PluginRpcSuccessSchema,
  PluginRpcFailureSchema,
]);

/**
 * Notifications of the transport itself, in both directions.
 * - `$/cancel { id }`: the sender no longer needs the answer to its request `id`; the receiver
 *   aborts the call (a plugin sees its call's signal abort) and answers `cancelled` or nothing.
 * - `$/stream { call, stream }`: the plugin opened its outgoing binary stream `stream` for the
 *   call `call` (WIT `bytes.open`). Sent before any byte, so the host reads it while the plugin is
 *   still writing; the call's result then names the same stream.
 * - `$/compiled { file, key }`: where a WebAssembly plugin's process finds its compiled form. Only from the
 *   Rust core to the process it starts for such a plugin, before `lifecycle.hello` (ADR-0042); the plugin's
 *   code never sees it.
 */
export const PLUGIN_RPC_CANCEL = "$/cancel";
export const PLUGIN_RPC_STREAM = "$/stream";
export const PLUGIN_RPC_COMPILED = "$/compiled";

export const PluginRpcCancelParamsSchema = z.object({ id: PluginRpcIdSchema });

export const PluginRpcStreamParamsSchema = z.object({
  call: PluginRpcIdSchema,
  stream: z.int().min(0).max(4_294_967_295),
});

/**
 * The compiled form of a WebAssembly plugin (ADR-0042). It is machine code, so its process loads the file
 * only when `key` proves that the core wrote it. The key is for this one file and never on a command line.
 */
export const CompiledPluginSchema = z.object({
  /** OS path. */
  file: z.string().min(1),
  key: z.string().regex(/^[0-9a-f]{64}$/),
});

export type PluginRpcMessage = z.infer<typeof PluginRpcMessageSchema>;
export type PluginRpcRequest = z.infer<typeof PluginRpcRequestSchema>;
export type PluginRpcNotification = z.infer<typeof PluginRpcNotificationSchema>;
