import type { Logger, PluginStoreAccess, ProcessLauncher, RootRegistry } from "@fdash-app/application";
import type { WorkerRoot } from "@fdash-app/contracts";

export interface PoolTimers {
  setTimeout(callback: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
  now(): number;
}

export interface ForkWorkerPoolOptions {
  readonly launcher: ProcessLauncher;
  /** The built worker entry (`apps/worker/dist/main.js`), injected by the composition root. */
  readonly workerEntry: string;
  /** Extra runtime flags, for example a resolution condition when running from sources. */
  readonly runtimeArgs?: readonly string[];
  /** Environment the worker gets; the server's environment is not inherited. */
  readonly env?: Readonly<Record<string, string>>;
  /** How a worker reaches a configured root (OS path and probed capabilities). */
  readonly describeRoot: (rootId: string) => WorkerRoot | undefined;
  /** Used to delete announced partial files of killed workers. */
  readonly roots: RootRegistry;
  readonly logger: Logger;
  readonly timers: PoolTimers;
  readonly heartbeatIntervalMs: number;
  readonly heartbeatTimeoutMs: number;
  readonly cancelGraceMs: number;
  /** After SIGTERM, how long until SIGKILL (brief 7.4: 3 s). */
  readonly killGraceMs: number;
  readonly verifyCrossDeviceMoveWithChecksum: boolean;
  /** Whether workers may call local filesystems synchronously (ADR-0039). */
  readonly synchronousFileCalls: boolean;
  /**
   * The longest the startup cleanup worker may run before it is killed and the jobs that wait for
   * it start anyway (R-B1). Default `DEFAULT_CLEANUP_TIME_LIMIT_MS`.
   */
  readonly cleanupTimeLimitMs?: number;
  /** Finds leftover workers of a previous server run; empty where the platform cannot tell. */
  readonly findOrphans?: (jobIds: ReadonlySet<string>) => Promise<readonly number[]>;
  readonly killPid?: (pid: number) => void;
  /** Kills the plugin sandboxes that a worker which was killed left behind, and answers their process ids. */
  readonly killLeftSandboxes?: (jobId: string, workerPid: number) => Promise<readonly number[]>;
  /** How plugin tasks run (ADR-0013, ADR-0024); without it they fail as unsupported. */
  readonly pluginTasks?: WorkerPluginTaskOptions;
}

/** What a worker needs to run plugin code in a sandbox process of its own. */
export interface WorkerPluginTaskOptions {
  /** The plugin process entry (`apps/plugin-host/dist/main.js`). */
  readonly sandboxEntry: string;
  readonly runtimeArgs: readonly string[];
  /** Locations the sandbox's own code needs to read (the application folder). */
  readonly readPaths: readonly string[];
  /** What the sandbox announces in `lifecycle.hello` (context `task`). */
  readonly hello: {
    readonly hostVersion: string;
    readonly sdkVersions: readonly string[];
    readonly capabilities: readonly string[];
  };
  /** Serves the task's `kv` and `settings` requests (only the server writes them). */
  readonly store: PluginStoreAccess;
}
