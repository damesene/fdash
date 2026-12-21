// Replaced by the generated runtime interface (M5 WIT).
import { z } from "zod";
import { PluginHelloReplySchema, PluginHostHelloSchema } from "./handshake.ts";
import { JsonRpcRequestSchema, JsonRpcResponseSchema } from "./rpc.ts";

/**
 * Messages on the `MessageTransport` between the core and a plugin host process (M5 layer 1): the
 * minimum the host lifecycle needs. The plugin runtime interface (what plugin code calls and
 * implements) is generated from WIT in layer 2 and replaces this file; keep it small.
 *
 * Order: the core starts the host with the plugin's folder and entry as arguments
 * (`pluginHostArgs`), sends `hello`; the host loads the plugin and answers `helloReply` or
 * `loadFailed` (then exits). Calls are JSON-RPC requests (`activate`, `deactivate`, the plugin's
 * methods) with `PluginHostCallParams`; the host answers each with a JSON-RPC response and may send
 * `log` lines at any time. Every message is plain JSON, so a host or a core in another language
 * speaks the same protocol.
 */

/** The SDK versions this fdash implements, newest first (`hello.sdkVersions`). */
export const PLUGIN_SDK_VERSIONS = ["0.1.0"] as const;

export const PluginHostLoadFailedSchema = z.strictObject({
  type: z.literal("loadFailed"),
  message: z.string().max(2_000),
});

export const PluginHostLogSchema = z.strictObject({
  type: z.literal("log"),
  level: z.enum(["debug", "info", "warn", "error"]),
  message: z.string().max(4_000),
});

/** What the core sends to a host. */
export const CoreToPluginHostSchema = z.union([PluginHostHelloSchema, JsonRpcRequestSchema]);

/** What a host sends to the core; anything else is a protocol error and the host is killed. */
export const PluginHostToCoreSchema = z.union([
  PluginHelloReplySchema,
  PluginHostLoadFailedSchema,
  PluginHostLogSchema,
  JsonRpcResponseSchema,
]);

const ARG_PREFIXES = {
  pluginId: "--fdash-plugin=",
  location: "--plugin-dir=",
  entry: "--plugin-entry=",
} as const;

export interface PluginHostArgs {
  readonly pluginId: string;
  /** Folder of the plugin package (an OS path, only for the host). */
  readonly location: string;
  /** Server entry relative to the folder. */
  readonly entry: string;
}

/** Command-line arguments of a plugin host process. */
export function pluginHostArgs(args: PluginHostArgs): string[] {
  return [
    `${ARG_PREFIXES.pluginId}${args.pluginId}`,
    `${ARG_PREFIXES.location}${args.location}`,
    `${ARG_PREFIXES.entry}${args.entry}`,
  ];
}

/** Reads the arguments `pluginHostArgs` wrote; `undefined` when one is missing. */
export function parsePluginHostArgs(argv: readonly string[]): PluginHostArgs | undefined {
  const value = (prefix: string) => argv.find((arg) => arg.startsWith(prefix))?.slice(prefix.length);
  const pluginId = value(ARG_PREFIXES.pluginId);
  const location = value(ARG_PREFIXES.location);
  const entry = value(ARG_PREFIXES.entry);
  return pluginId && location && entry ? { pluginId, location, entry } : undefined;
}

export type CoreToPluginHost = z.infer<typeof CoreToPluginHostSchema>;
export type PluginHostToCore = z.infer<typeof PluginHostToCoreSchema>;
