/**
 * The adapters every kind of process can reach. Each worker and plugin host loads this index with
 * its npm libraries at every start, so an adapter with a library that only the server needs belongs
 * to the `./server` entry (`runtime-bundles.process.test.ts` fails otherwise).
 */
export { type EventListener, InProcessEventBus } from "./events/in-process-event-bus.ts";
export { FetchHttpClient } from "./http/fetch-http-client.ts";
export { AllowAllAccessPolicy } from "./identity/allow-all-access-policy.ts";
export { SingleUserIdentityProvider } from "./identity/single-user-identity-provider.ts";
export {
  ForkPluginHostPool,
  type ForkPluginHostPoolOptions,
  type TrustedWorkerPlugin,
} from "./plugins/fork-plugin-host-pool.ts";
export { FsPluginAssetReader } from "./plugins/fs-plugin-asset-reader.ts";
export { FsPluginDiscovery, type FsPluginDiscoveryOptions } from "./plugins/fs-plugin-discovery.ts";
export { HmacUrlSigner } from "./plugins/hmac-url-signer.ts";
export { IncomingStreams, type StreamTimers } from "./plugins/incoming-streams.ts";
export { killLeftoverPluginHosts, PluginHostOwner } from "./plugins/leftover-plugin-hosts.ts";
export {
  FsPluginPackageManager,
  type FsPluginPackageManagerOptions,
} from "./plugins/package/fs-plugin-package-manager.ts";
export {
  type ExtraImports,
  exchangeHello,
  type PluginHostHello,
  PluginHostProcess,
  storeRequestOf,
} from "./plugins/plugin-host-process.ts";
export { pluginPackageDigest } from "./plugins/plugin-package-digest.ts";
export { RotatingUrlSigner, URL_KEY_ROTATION_MS } from "./plugins/rotating-url-signer.ts";
export {
  fromRuntimeError,
  fromRuntimePath,
  fromRuntimePlan,
  fromRuntimeReport,
  toRuntimeError,
  toRuntimePath,
  toRuntimeSegment,
} from "./plugins/runtime-mapping.ts";
export {
  CallSignal,
  type IncomingCall,
  namedParams,
  type PeerLink,
  type PeerTimers,
  positionalArgs,
  type RuntimeError,
  RuntimeFailure,
  type RuntimeOutcome,
  RuntimePeer,
  runtimeError,
} from "./plugins/runtime-peer.ts";
export { pumpToStream, streamBytes } from "./plugins/stream-bytes.ts";
export { callVfs, isVfsCall } from "./plugins/vfs-calls.ts";
export { ForkProcessLauncher, permissionArgs } from "./process/fork-process-launcher.ts";
export { ForkWorkerPool, heartbeatIntervalFor, WORKER_JOB_ARG } from "./process/fork-worker-pool.ts";
export { killLeftSandboxes, sandboxArgument } from "./process/left-sandboxes.ts";
export {
  findWorkerOrphans,
  killProcessGroup,
  type PartialFilePlace,
  removeExactPartialFiles,
  removePartialFiles,
} from "./process/orphan-cleanup.ts";
export { connectToParent } from "./process/parent-transport.ts";
export { type ProcessCommandLine, processCommandLines } from "./process/process-command-lines.ts";
export { SYSTEM_POOL_TIMERS } from "./process/system-pool-timers.ts";
export type {
  ForkWorkerPoolOptions,
  PoolTimers,
  WorkerPluginTaskOptions,
} from "./process/worker-pool-options.ts";
export { ProcessExitLifecycle, RESTART_EXIT_CODE } from "./system/process-exit-lifecycle.ts";
export { SystemClock } from "./system/system-clock.ts";
export { UuidV7IdGenerator } from "./system/uuid-v7-id-generator.ts";
export { ASYNC_FS, type FsCalls, type OpenFile } from "./vfs/fs-calls.ts";
export { LocalRootRegistry } from "./vfs/local-root-registry.ts";
export { synchronousFsFor } from "./vfs/synchronous-fs.ts";
