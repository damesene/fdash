import type {
  Logger,
  PluginGuestCall,
  PluginGuestResults,
  PluginHelloAnswer,
  PluginHostCall,
  PluginHostEvent,
  PluginHostPool,
  PluginHostSpec,
  PluginStoreAccess,
  ProcessLauncher,
} from "@fdash-app/application";
import { pluginHostArgs, type pluginRuntime } from "@fdash-app/contracts";
import { type DomainError, domainError, err, ok, type Result } from "@fdash-app/domain";
import { processResidentBytes } from "../process/process-resident-bytes.ts";
import type { PoolTimers } from "../process/worker-pool-options.ts";
import type { PluginHostOwner } from "./leftover-plugin-hosts.ts";
import { PluginHostProcess } from "./plugin-host-process.ts";
import { pluginPackageDigest } from "./plugin-package-digest.ts";
import { callRendition } from "./rendition-calls.ts";
import { fromRuntimeAction } from "./runtime-actions.ts";
import { toRuntimeColumnEntry, toRuntimeCommandRequest } from "./runtime-mapping.ts";
import { callVfs, isVfsCall } from "./vfs-calls.ts";

/** How long a killed host may take to be gone. */
const KILLED_GRACE_MS = 3_000;

export interface ForkPluginHostPoolOptions {
  readonly launcher: ProcessLauncher;
  /** The plugin host entry (`apps/plugin-host/dist/main.js`), injected by the composition root. */
  readonly hostEntry: string;
  /** Extra runtime flags, for example a resolution condition when running from sources. */
  readonly runtimeArgs?: readonly string[];
  /** Locations the host's own code needs to read (its app and dependencies). */
  readonly hostReadPaths: readonly string[];
  /** What the host announces in `hello` (ADR-0020). */
  readonly hello: {
    readonly hostVersion: string;
    readonly sdkVersions: readonly string[];
    readonly capabilities: readonly string[];
  };
  readonly logger: Logger;
  readonly timers: PoolTimers;
  /** Serves the plugins' `kv` and `settings` host imports. */
  readonly store: PluginStoreAccess;
  /** Longest wait for the plugin's `helloReply`, loading included. */
  readonly handshakeTimeoutMs: number;
  /** After `deactivate` and closing the link, how long until SIGTERM, and again until SIGKILL. */
  readonly stopGraceMs: number;
  /**
   * Built-in plugins whose host may start worker threads (ADR-0034, codec choice: `wasm-vips` is
   * built with threads): the id and the digest of the package fdash shipped, taken at startup from
   * the application folder. Only an
   * exact match gets `--allow-worker` and the capability `wasm.threads`; nothing a manifest says
   * grants it. Empty by default.
   */
  readonly trustedWorkerPlugins?: readonly TrustedWorkerPlugin[];
  /** Told to the hosts, so that a later start finds those this process leaves behind. */
  readonly owner?: PluginHostOwner;
  /** Computes a package's digest; `pluginPackageDigest` by default (tests replace it). */
  readonly digestOf?: (location: string) => Promise<string>;
  /** Reads a process's resident set in bytes; `processResidentBytes` by default. */
  readonly memoryOf?: (pid: number) => Promise<number | undefined>;
}

/** A built-in plugin the core lets start worker threads, by id and package digest. */
export interface TrustedWorkerPlugin {
  readonly pluginId: string;
  /** `pluginPackageDigest` of the package as shipped, lower-case hex. */
  readonly sha256: string;
}

/** The capability a host started with `--allow-worker` offers in addition (ADR-0034). */
const WASM_THREADS = "wasm.threads";

/**
 * One plugin host process per plugin (brief 8.4 default), started through `ProcessLauncher` with
 * the Node permission model (ADR-0003): read access to the host code and the plugin's folder, no
 * writes, no network (whatever the manifest lists: Node's `--allow-net` is not scoped to hosts,
 * and a plugin's HTTP goes through the core, M5-1), no child processes, and no workers except for
 * a trusted built-in plugin whose package digest the core recorded (ADR-0034). Process
 * mechanics only; lifecycle policy is the application's `PluginHostCoordinator`.
 */
export class ForkPluginHostPool implements PluginHostPool {
  readonly #options: ForkPluginHostPoolOptions;
  readonly #hosts = new Map<string, PluginHostProcess>();
  #listener: (event: PluginHostEvent) => void = () => undefined;

  constructor(options: ForkPluginHostPoolOptions) {
    this.#options = options;
  }

  onEvent(listener: (event: PluginHostEvent) => void): void {
    this.#listener = listener;
  }

  async activate(spec: PluginHostSpec): Promise<Result<PluginHelloAnswer, DomainError>> {
    if (this.#hosts.has(spec.pluginId)) await this.kill(spec.pluginId);
    const threads = await this.#mayStartWorkers(spec);
    let host: PluginHostProcess;
    try {
      const child = this.#options.launcher.spawn({
        entry: this.#options.hostEntry,
        args: [
          ...pluginHostArgs({ pluginId: spec.pluginId, location: spec.location, entry: spec.serverEntry }),
          ...(this.#options.owner === undefined ? [] : [this.#options.owner.argument()]),
        ],
        ...(this.#options.runtimeArgs === undefined ? {} : { runtimeArgs: this.#options.runtimeArgs }),
        permissions: {
          fsRead: [...this.#options.hostReadPaths, spec.location],
          fsWrite: [],
          allowNetwork: false,
          allowChildProcess: false,
          allowWorkers: threads,
        },
      });
      host = new PluginHostProcess(spec.pluginId, child, this.#options.timers, {
        store: this.#options.store,
      });
    } catch (error) {
      return err(
        domainError("PLUGIN_ERROR", "The plugin host could not be started", {
          pluginId: spec.pluginId,
          reason: String(error),
        }),
      );
    }
    this.#hosts.set(spec.pluginId, host);
    host.onLog((level, message) => this.#listener({ type: "log", pluginId: spec.pluginId, level, message }));
    void host.exited.then((reason) => {
      if (this.#hosts.get(spec.pluginId) === host) this.#hosts.delete(spec.pluginId);
      this.#listener({ type: "exited", pluginIds: [spec.pluginId], reason });
    });
    const { hello } = this.#options;
    const offered = threads ? { ...hello, capabilities: [...hello.capabilities, WASM_THREADS] } : hello;
    const answer = await host.handshake(offered, this.#options.handshakeTimeoutMs);
    if (!answer.ok) {
      this.#options.logger.warn("Plugin host handshake failed", {
        pluginId: spec.pluginId,
        reason: answer.error.details?.reason,
      });
      await this.#forget(host);
    }
    return answer;
  }

  async call<C extends PluginGuestCall>(
    request: PluginHostCall<C>,
  ): Promise<Result<PluginGuestResults[C["method"]], DomainError>> {
    const host = this.#hosts.get(request.pluginId);
    if (host === undefined) {
      return err(
        domainError("PLUGIN_ERROR", "The plugin is not active", {
          pluginId: request.pluginId,
          reason: "stopped",
        }),
      );
    }
    const call: PluginGuestCall = request.call;
    if (call.method === "lifecycle.activate") {
      const done = await host.call(
        "lifecycle.activate",
        () => ({ activation: { event: call.event } }),
        undefined,
        request.timeoutMs,
      );
      return (done.ok ? ok(undefined) : done) as Result<PluginGuestResults[C["method"]], DomainError>;
    }
    if (isVfsCall(call)) {
      return (await callVfs(host, call, request.caller, request.timeoutMs)) as Result<
        PluginGuestResults[C["method"]],
        DomainError
      >;
    }
    if (call.method === "renditions.render") {
      return (await callRendition(host, call, request.caller, request.timeoutMs)) as Result<
        PluginGuestResults[C["method"]],
        DomainError
      >;
    }
    if (call.method === "columns.compute") {
      const values = await host.call(
        "columns.compute",
        (id) => ({
          call: { id, caller: request.caller },
          columnId: call.columnId,
          entries: call.entries.map(toRuntimeColumnEntry),
        }),
        request.caller,
        request.timeoutMs,
      );
      // The peer validated the answer against the generated result schema (JSON values).
      return values as Result<PluginGuestResults[C["method"]], DomainError>;
    }
    const answer = await host.call(
      "commands.invoke",
      (id) => ({
        call: { id, caller: request.caller },
        request: toRuntimeCommandRequest(call.commandId, call.context),
      }),
      request.caller,
      request.timeoutMs,
    );
    if (!answer.ok) return answer;
    // The peer validated the answer against the generated `commands.invoke` result schema.
    return fromRuntimeAction(answer.value as pluginRuntime.Action, request.pluginId) as Result<
      PluginGuestResults[C["method"]],
      DomainError
    >;
  }

  /** Whether the plugin is a trusted built-in whose package is exactly the one recorded at startup. */
  async #mayStartWorkers(spec: PluginHostSpec): Promise<boolean> {
    const trusted = this.#options.trustedWorkerPlugins?.find((entry) => entry.pluginId === spec.pluginId);
    if (trusted === undefined) return false;
    let digest: string;
    try {
      digest = await (this.#options.digestOf ?? pluginPackageDigest)(spec.location);
    } catch {
      digest = "";
    }
    if (digest === trusted.sha256) return true;
    this.#options.logger.warn(
      "A plugin's package differs from the one shipped with fdash; it gets no worker threads",
      {
        pluginId: spec.pluginId,
      },
    );
    return false;
  }

  async memoryUsage(pluginId: string): Promise<number | undefined> {
    const pid = this.#hosts.get(pluginId)?.pid;
    if (pid === undefined) return undefined;
    return (this.#options.memoryOf ?? processResidentBytes)(pid);
  }

  async release(pluginId: string): Promise<void> {
    const host = this.#hosts.get(pluginId);
    if (host === undefined) return;
    this.#hosts.delete(pluginId);
    await host.call("lifecycle.deactivate", () => ({}), undefined, this.#options.stopGraceMs);
    host.requestStop();
    await this.#escalate(host);
  }

  async kill(pluginId: string): Promise<void> {
    const host = this.#hosts.get(pluginId);
    if (host === undefined) return;
    await this.#forget(host);
  }

  async stopAll(): Promise<void> {
    await Promise.all([...this.#hosts.keys()].map((pluginId) => this.release(pluginId)));
  }

  async #forget(host: PluginHostProcess): Promise<void> {
    if (this.#hosts.get(host.pluginId) === host) this.#hosts.delete(host.pluginId);
    await this.#killed(host);
  }

  /** Waits for a host asked to stop; SIGTERM, then SIGKILL, each after the grace period. */
  async #escalate(host: PluginHostProcess): Promise<void> {
    if (await this.#exitsWithin(host, this.#options.stopGraceMs)) return;
    host.kill("SIGTERM");
    if (await this.#exitsWithin(host, this.#options.stopGraceMs)) return;
    await this.#killed(host);
  }

  /**
   * Kills a host and waits until it is gone, but not for ever: one that hangs in the kernel, on a
   * disk that does not answer, ends only when that does.
   */
  async #killed(host: PluginHostProcess): Promise<void> {
    host.kill("SIGKILL");
    if (await this.#exitsWithin(host, KILLED_GRACE_MS)) return;
    const { pluginId, pid } = host;
    this.#options.logger.error("A killed plugin host does not end; going on without it", { pluginId, pid });
  }

  #exitsWithin(host: PluginHostProcess, ms: number): Promise<boolean> {
    return new Promise((resolve) => {
      const timer = this.#options.timers.setTimeout(() => resolve(false), ms);
      void host.exited.then(() => {
        this.#options.timers.clearTimeout(timer);
        resolve(true);
      });
    });
  }
}
