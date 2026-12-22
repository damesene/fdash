import { callVfs, isVfsCall, PluginHostProcess, toRuntimePath } from "@fdash-app/adapters-node";
import type {
  ManagedProcess,
  MountHostCalls,
  PluginGuestCall,
  PluginGuestResults,
  ProcessSpec,
} from "@fdash-app/application";
import {
  missingCapabilities,
  pluginHostArgs,
  type pluginRuntime,
  type WorkerJob,
} from "@fdash-app/contracts";
import { type DomainError, domainError, err, ok, type Result } from "@fdash-app/domain";
import type { OperationIo, PluginOperationRunner, PluginOperationStep } from "../executor/types.ts";
import { TaskFiles } from "../plugin-task/task-files.ts";

import { type DownloadOutput, type Handler, operationImports } from "./operation-imports.ts";

/** What sandboxes need of a job: its plugins and how to start them (a plan or a download job). */
type SandboxJob = Pick<Extract<WorkerJob, { kind: "plan" }>, "plugins" | "sandbox" | "hello" | "caller">;

/** How long the handshake (loading the plugin included) may take. */
const SANDBOX_HELLO_TIMEOUT_MS = 30_000;
/** A provider call's answer (a `vfs.read` answers with its stream at once). */
const VFS_CALL_TIMEOUT_MS = 120_000;

export interface SandboxEnvironment {
  readonly spawn: (spec: ProcessSpec) => ManagedProcess;
  readonly setTimeout: (callback: () => void, ms: number) => unknown;
  readonly clearTimeout: (handle: unknown) => void;
  readonly signal: AbortSignal;
  readonly log: (pluginId: string, level: "debug" | "info" | "warn" | "error", message: string) => void;
}

interface Sandbox {
  readonly host: PluginHostProcess;
  readonly child: ManagedProcess;
  /** Host import handlers of the running operation calls, by call id. */
  readonly handlers: Map<number, Handler>;
}

/**
 * The plugin sandboxes of one plan job (ADR-0013): one process per plugin, started on first use
 * with the same restrictions as a task's sandbox (read access to the application and the plugin's
 * folder only, no writes, no network, no children, in the worker's process group), context
 * `sandbox`. They serve the job's mounts (VFS provider calls, `source.read` from the mount's
 * source) and run its plugin operations, whose host imports are `files` (inputs only), `outputs`
 * and `job.progress`. Cancelling the job kills them. A download job (ADR-0033) runs its one
 * operation in them the same way.
 */
export class PlanSandboxes implements MountHostCalls, PluginOperationRunner {
  readonly #job: SandboxJob;
  readonly #env: SandboxEnvironment;
  readonly #sandboxes = new Map<string, Promise<Result<Sandbox, DomainError>>>();

  constructor(job: SandboxJob, env: SandboxEnvironment) {
    this.#job = job;
    this.#env = env;
    env.signal.addEventListener("abort", () => this.#killAll(), { once: true });
  }

  async call<C extends PluginGuestCall>(
    pluginId: string,
    call: C,
    caller: { readonly id: string; readonly displayName: string },
  ): Promise<Result<PluginGuestResults[C["method"]], DomainError>> {
    if (!isVfsCall(call)) {
      return err(domainError("UNSUPPORTED", "Only provider calls run in a job's sandbox", { pluginId }));
    }
    const sandbox = await this.#sandbox(pluginId);
    if (!sandbox.ok) return sandbox;
    return callVfs(
      sandbox.value.host,
      call,
      { userId: caller.id, displayName: caller.displayName },
      VFS_CALL_TIMEOUT_MS,
    );
  }

  lease(): () => void {
    // Sandboxes live as long as their job; nothing idles them out.
    return () => undefined;
  }

  /** An operation a plan runs; one run as a download job's (ADR-0033) is none. */
  outputKind(pluginId: string, operationId: string): "file" | "directory" | undefined {
    const kind = this.#declaredKind(pluginId, operationId);
    return kind === "download" ? undefined : kind;
  }

  /**
   * Runs a plan's plugin operation, or with `download` a download job's (ADR-0033): its one output
   * is the download's file, which goes where `download` sends it.
   */
  async run(
    operation: PluginOperationStep,
    io: OperationIo,
    download?: DownloadOutput,
  ): Promise<Result<void, DomainError>> {
    const kind = this.#declaredKind(operation.pluginId, operation.operationId);
    const sandbox = await this.#sandbox(operation.pluginId);
    if (!sandbox.ok) return sandbox;
    if (kind === undefined || (kind === "download") !== (download !== undefined)) {
      return err(domainError("PLUGIN_ERROR", "Unknown operation"));
    }
    const { host, child, handlers } = sandbox.value;
    const writes: Promise<Result<void, DomainError>>[] = [];
    const files = new TaskFiles(
      (path) => io.input(path),
      () => child.openStream(),
      this.#env.signal,
      io.inputBytes,
    );
    const handler = operationImports(host, files, io, writes, download);
    let callId: number | undefined;
    const caller = this.#caller();
    const done = await host.call(
      "operations.run",
      (id) => {
        callId = id;
        handlers.set(id, handler);
        return {
          call: { id, caller },
          request: {
            operationId: operation.operationId,
            input: operation.input as pluginRuntime.JsonValue,
            inputs: operation.inputs.map(toRuntimePath),
            outputs: download === undefined ? operation.declaredOutputs.map(toRuntimePath) : [download.path],
            outputKind: kind,
          } satisfies pluginRuntime.OperationRequest,
        };
      },
      caller,
      undefined,
    );
    const written = await Promise.all(writes);
    if (callId !== undefined) handlers.delete(callId);
    if (this.#env.signal.aborted) return err(domainError("CANCELLED", "The job was cancelled"));
    if (!done.ok) return done;
    return written.find((result) => !result.ok) ?? ok();
  }

  #declaredKind(pluginId: string, operationId: string): "file" | "directory" | "download" | undefined {
    const plugin = this.#job.plugins.find((candidate) => candidate.id === pluginId);
    const outputs = plugin?.operationOutputs;
    return outputs !== undefined && Object.hasOwn(outputs, operationId) ? outputs[operationId] : undefined;
  }

  /** Ends every sandbox: closes its link and kills it when it does not end within 2 s. */
  async close(): Promise<void> {
    const sandboxes = await Promise.all(this.#sandboxes.values());
    this.#sandboxes.clear();
    await Promise.all(
      sandboxes.map(async (sandbox) => {
        if (!sandbox.ok) return;
        sandbox.value.host.requestStop();
        const timer = this.#env.setTimeout(() => sandbox.value.host.kill("SIGKILL"), 2_000);
        await sandbox.value.host.exited;
        this.#env.clearTimeout(timer);
      }),
    );
  }

  #caller(): { userId: string; displayName: string } {
    const caller = this.#job.caller;
    return caller === undefined
      ? { userId: "owner", displayName: "owner" }
      : { userId: caller.userId, displayName: caller.displayName };
  }

  #killAll(): void {
    for (const pending of this.#sandboxes.values()) {
      void pending.then((sandbox) => {
        if (sandbox.ok) sandbox.value.host.kill("SIGKILL");
      });
    }
  }

  #sandbox(pluginId: string): Promise<Result<Sandbox, DomainError>> {
    let pending = this.#sandboxes.get(pluginId);
    if (pending === undefined) {
      pending = this.#start(pluginId);
      this.#sandboxes.set(pluginId, pending);
    }
    return pending;
  }

  async #start(pluginId: string): Promise<Result<Sandbox, DomainError>> {
    const { sandbox: launch, hello } = this.#job;
    const plugin = this.#job.plugins.find((candidate) => candidate.id === pluginId);
    if (plugin === undefined || launch === undefined || hello === undefined) {
      return err(
        domainError("PLUGIN_ERROR", `The job may not run the plugin '${pluginId}'`, {
          pluginId,
          reason: "notInJob",
        }),
      );
    }
    if (this.#env.signal.aborted) return err(domainError("CANCELLED", "The job was cancelled"));
    const child = this.#env.spawn({
      entry: launch.entry,
      args: pluginHostArgs({ pluginId, location: plugin.directory, entry: plugin.serverEntry }),
      runtimeArgs: launch.runtimeArgs,
      permissions: {
        fsRead: [...launch.readPaths, plugin.directory],
        fsWrite: [],
        allowNetwork: false,
        allowChildProcess: false,
        allowWorkers: false,
      },
      sameGroup: true,
    });
    const handlers = new Map<number, Handler>();
    const host = new PluginHostProcess(
      pluginId,
      child,
      { setTimeout: this.#env.setTimeout, clearTimeout: this.#env.clearTimeout },
      { imports: (method, params, call) => handlers.get(call)?.(method, params) },
    );
    host.onLog((level, message) => this.#env.log(pluginId, level, message));
    const answer = await host.handshake(hello, SANDBOX_HELLO_TIMEOUT_MS, "sandbox");
    if (!answer.ok) {
      host.kill("SIGKILL");
      return answer;
    }
    const missing = missingCapabilities(hello, answer.value);
    if (missing.length > 0) {
      host.kill("SIGKILL");
      return err(
        domainError("PLUGIN_ERROR", `The plugin needs ${missing.join(", ")}, which jobs do not offer`, {
          pluginId,
          reason: "handshake",
        }),
      );
    }
    return ok({ host, child, handlers });
  }
}
