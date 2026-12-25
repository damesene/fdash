/**
 * How the core starts a plugin process: the plugin host (ADR-0003, brief 8.4) and the plugin
 * sandbox of a job (ADR-0013) run the same entry, `apps/plugin-host`. Everything after the start
 * is the plugin runtime interface (`pluginRuntime`, ADR-0023) on a `MessageTransport`: JSON-RPC 2.0
 * (`runtime-envelope.ts`), the handshake `lifecycle.hello` first, then the calls. The context the
 * plugin runs in (host, task, sandbox) travels in the handshake, not in these arguments.
 */

/** The SDK versions this fdash implements, newest first (`hello.sdkVersions`). */
export const PLUGIN_SDK_VERSIONS = ["0.6.0", "0.5.0", "0.4.0", "0.3.0", "0.2.0", "0.1.0"] as const;

const ARG_PREFIXES = {
  pluginId: "--fdash-plugin=",
  location: "--plugin-dir=",
  entry: "--plugin-entry=",
} as const;

export interface PluginHostArgs {
  readonly pluginId: string;
  /** Folder of the plugin package (an OS path, only for the plugin process). */
  readonly location: string;
  /** Server entry relative to the folder. */
  readonly entry: string;
}

/** Command-line arguments of a plugin process. */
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
