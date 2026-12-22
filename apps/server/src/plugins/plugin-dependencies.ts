import { join } from "node:path";
import {
  ForkPluginHostPool,
  ForkProcessLauncher,
  FsPluginAssetReader,
  FsPluginDiscovery,
  FsPluginPackageManager,
  HmacUrlSigner,
  SYSTEM_POOL_TIMERS,
  SystemClock,
} from "@fdash-app/adapters-node";
import { JsonPluginStateRepository } from "@fdash-app/adapters-node/server";
import {
  type Clock,
  DEFAULT_CRASH_POLICY,
  type Logger,
  type PluginHostOffer,
  type PluginKvStore,
  type PluginSettingsRepository,
  type PluginStoreAccess,
} from "@fdash-app/application";
import {
  DEFAULT_PLUGIN_MAX_HEAP_MEGABYTES,
  PLUGIN_CAPABILITIES,
  PLUGIN_SDK_VERSIONS,
  type PluginCapability,
  WITHDRAWN_PLUGIN_CAPABILITIES,
} from "@fdash-app/contracts";
import type { PluginDependencies } from "@fdash-app/core-api";

/**
 * Capabilities of the plugin runtime this build does not implement yet (ADR-0020), each with its
 * reason. Every other name of `PLUGIN_CAPABILITIES` is offered, so a new capability is one edit in
 * `contracts` and implementing one removes it here (M5-20). One list for every run context: a host
 * import that a context lacks (`files` in the plugin host) answers `unsupported` there.
 */
// Empty since plugin columns landed (M5-2); a future capability waits here until it is built.
const NOT_YET_OFFERED: readonly PluginCapability[] = [];

/** Host capabilities this build offers plugins: what a plugin may require (ADR-0020). */
export const OFFERED_CAPABILITIES: readonly string[] = PLUGIN_CAPABILITIES.filter(
  (capability) => !NOT_YET_OFFERED.includes(capability) && !(capability in WITHDRAWN_PLUGIN_CAPABILITIES),
);

const PLUGIN_OFFER: PluginHostOffer = {
  sdkVersions: PLUGIN_SDK_VERSIONS,
  capabilities: OFFERED_CAPABILITIES,
};

export interface PluginWiringOptions {
  /** The configuration folder: installed plugins in `plugins/<id>/<version>/`, state in `plugins/state.json`. */
  readonly configDir: string;
  /** Built-in plugins shipped with fdash (`<app>/plugins`). */
  readonly builtinDir: string;
  /** The plugin host entry (`apps/plugin-host/dist/main.js`). */
  readonly hostEntry: string;
  /** What the host's own code needs to read (the application folder with its dependencies). */
  readonly hostReadPaths: readonly string[];
  readonly runtimeArgs?: readonly string[];
  /**
   * Heap limit of each plugin process, host and job sandbox (`plugins.maxHeapMegabytes`, M5-17);
   * the configuration's default when absent, so no plugin process runs unbounded.
   */
  readonly maxHeapMegabytes?: number;
  /** Build version announced to plugins in `hello`. */
  readonly version: string;
  readonly logger: Logger;
  readonly callTimeoutMs: number;
  readonly idleMs: number;
  /** Serves the plugins' `kv` and `settings` host imports. */
  readonly store: PluginStoreAccess;
  /** Plugin key-value data, deleted with a removal that asks for it (brief 8.4). */
  readonly kv?: Pick<PluginKvStore, "deletePlugin">;
  /** Expiry of staged packages; the system clock by default. */
  readonly clock?: Clock;
  /** Plugin settings the owner edits; the same store `store` serves to plugin code. */
  readonly settings?: PluginSettingsRepository;
}

/** The Node adapters of the plugin ports, as the server and its process tests wire them. */
export function nodePluginDependencies(options: PluginWiringOptions): PluginDependencies {
  return {
    discovery: new FsPluginDiscovery({
      builtinDir: options.builtinDir,
      installedDir: join(options.configDir, "plugins"),
      logger: options.logger,
    }),
    // Installed packages and their staged changes, applied at the next start (brief 8.4).
    packages: new FsPluginPackageManager({
      pluginsDir: join(options.configDir, "plugins"),
      builtinDir: options.builtinDir,
      dataDir: join(options.configDir, "plugin-data"),
      offer: PLUGIN_OFFER,
      clock: options.clock ?? new SystemClock(),
      logger: options.logger,
    }),
    ...(options.kv === undefined ? {} : { kv: options.kv }),
    ...(options.settings === undefined ? {} : { settings: options.settings }),
    state: new JsonPluginStateRepository(options.configDir),
    hosts: new ForkPluginHostPool({
      launcher: new ForkProcessLauncher(),
      hostEntry: options.hostEntry,
      runtimeArgs: pluginRuntimeArgs(options),
      hostReadPaths: options.hostReadPaths,
      hello: { hostVersion: options.version, ...PLUGIN_OFFER },
      logger: options.logger,
      timers: SYSTEM_POOL_TIMERS,
      handshakeTimeoutMs: Math.max(options.callTimeoutMs, 10_000),
      stopGraceMs: 2_000,
      store: options.store,
    }),
    offer: PLUGIN_OFFER,
    limits: {
      callTimeoutMs: options.callTimeoutMs,
      idleMs: options.idleMs,
      crashPolicy: DEFAULT_CRASH_POLICY,
    },
    assets: new FsPluginAssetReader(),
    urlSigner: new HmacUrlSigner(),
  };
}

/**
 * Runtime flags of every plugin process: the configured ones plus the heap limit. A sandbox gets
 * them explicitly; it does not inherit its worker's own limit.
 */
function pluginRuntimeArgs(options: PluginWiringOptions): string[] {
  const megabytes = options.maxHeapMegabytes ?? DEFAULT_PLUGIN_MAX_HEAP_MEGABYTES;
  return [...(options.runtimeArgs ?? []), `--max-old-space-size=${megabytes}`];
}

/** How job workers run plugin tasks: the same plugin process entry as hosts, context `task`. */
export function pluginTaskOptions(options: PluginWiringOptions) {
  return {
    sandboxEntry: options.hostEntry,
    runtimeArgs: pluginRuntimeArgs(options),
    readPaths: options.hostReadPaths,
    hello: { hostVersion: options.version, ...PLUGIN_OFFER },
    store: options.store,
  };
}
