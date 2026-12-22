import {
  fromRuntimeError,
  RuntimeFailure,
  type RuntimeOutcome,
  RuntimePeer,
  runtimeError,
  storeRequestOf,
} from "@fdash-app/adapters-node";
import type {
  ChoiceAnswer,
  ChoiceQuestion,
  HttpClient,
  ManagedProcess,
  PluginStoreRequest,
  ProcessSpec,
  RootRegistry,
} from "@fdash-app/application";
import {
  missingCapabilities,
  type PluginTaskOutput,
  pluginHostArgs,
  pluginRuntime,
  type WorkerJob,
} from "@fdash-app/contracts";
import { type DomainError, domainError, type JobProgress } from "@fdash-app/domain";
import { registryScope, TaskFiles } from "./task-files.ts";
import { serveHttpFetch } from "./task-http.ts";

type PluginTaskJob = Extract<WorkerJob, { kind: "pluginTask" }>;

/** How long the handshake (loading the plugin included) may take. */
const SANDBOX_HELLO_TIMEOUT_MS = 30_000;
/** Progress reaches the supervisor at most this often (brief 7.3: four per second). */
const PROGRESS_INTERVAL_MS = 250;

/** What the worker gives a plugin task: its link to the supervisor, its clock and the roots. */
export interface PluginTaskEnvironment {
  readonly spawn: (spec: ProcessSpec) => ManagedProcess;
  readonly roots: RootRegistry;
  readonly signal: AbortSignal;
  readonly now: () => number;
  readonly setTimeout: (callback: () => void, ms: number) => unknown;
  readonly clearTimeout: (handle: unknown) => void;
  readonly progress: (progress: JobProgress) => void;
  /** Asks the user; `undefined` when the job is cancelled meanwhile. */
  readonly ask: (question: Omit<ChoiceQuestion, "questionId">) => Promise<ChoiceAnswer | undefined>;
  /** The plugin's `kv` and `settings`, served by the server. */
  readonly store: (request: PluginStoreRequest) => Promise<RuntimeOutcome>;
  readonly log: (level: "debug" | "info" | "warn" | "error", message: string) => void;
  /** Makes the task's `http.fetch` requests; without it they answer `unsupported`. */
  readonly http?: HttpClient;
}

export type PluginTaskOutcome =
  | { readonly status: "succeeded"; readonly output: PluginTaskOutput }
  | { readonly status: "cancelled" }
  | { readonly status: "failed"; readonly error: DomainError };

/**
 * Runs a plugin task (brief 8.1, ADR-0013, ADR-0024): starts the plugin in a sandbox process of its
 * own (the plugin process entry, Node permission model: read access to the application and the
 * plugin's folder only, no writes, no network, no children), in the worker's process group so it
 * dies with the worker; says `hello` with context `task`, calls `tasks.run` and serves the host
 * imports a task has: `log`, `kv`, `settings`, read-only `files`, `job.progress`, `job.ask` and
 * `http.fetch` to the hosts of its network permission (made by the worker, brief 8.8).
 * Cancelling the job sends `$/cancel`; the supervisor's escalation kills worker and sandbox.
 */
export async function runPluginTask(
  job: PluginTaskJob,
  env: PluginTaskEnvironment,
): Promise<PluginTaskOutcome> {
  const pluginId = job.task.pluginId;
  const child = env.spawn({
    entry: job.sandbox.entry,
    args: pluginHostArgs({ pluginId, location: job.plugin.directory, entry: job.plugin.serverEntry }),
    runtimeArgs: job.sandbox.runtimeArgs,
    permissions: {
      fsRead: [...job.sandbox.readPaths, job.plugin.directory],
      fsWrite: [],
      allowNetwork: false,
      allowChildProcess: false,
      allowWorkers: false,
    },
    sameGroup: true,
  });
  const files = new TaskFiles(registryScope(env.roots), () => child.openStream(), env.signal);
  const progress = new ThrottledProgress(env);
  let protocolError: string | undefined;
  let ended = false;
  const peer = new RuntimePeer({
    link: child,
    serves: pluginRuntime.HOST_METHODS,
    calls: pluginRuntime.GUEST_METHODS,
    timers: { setTimeout: env.setTimeout, clearTimeout: env.clearTimeout },
    handle: (method, params) => serve(method, params),
    unexpected: (error) => runtimeError("ioError", error instanceof Error ? error.message : "Worker failure"),
    onProtocolError: (reason) => {
      protocolError = reason;
      child.kill("SIGKILL");
    },
  });
  child.onMessage((message) => peer.receive(message));
  const exited = new Promise<void>((resolve) =>
    child.onExit(() => {
      ended = true;
      peer.close(runtimeError("ioError", "The plugin process ended"));
      resolve();
    }),
  );

  const serve = async (method: string, params: Readonly<Record<string, unknown>>): Promise<unknown> => {
    switch (method) {
      case "log.write":
        env.log(params.level as "debug" | "info" | "warn" | "error", String(params.message).slice(0, 4_000));
        return undefined;
      case "files.stat":
        return files.stat(params.path as pluginRuntime.VfsPath);
      case "files.listDir":
        return files.listDir(params.path as pluginRuntime.VfsPath, params.cursor as string | undefined);
      case "files.read":
        return files.read(
          params.path as pluginRuntime.VfsPath,
          params.offset as number | undefined,
          params.length as number | undefined,
        );
      case "job.progress":
        progress.update(params.update as pluginRuntime.ProgressUpdate);
        return undefined;
      case "job.ask":
        return ask(params.question as pluginRuntime.Question);
      case "http.fetch":
        return serveHttpFetch(params.request as pluginRuntime.HttpRequest, {
          http: env.http,
          allowlist: job.network,
          signal: env.signal,
          openStream: () => child.openStream(),
        });
      default: {
        const request = storeRequestOf(method, params);
        if (request === undefined) {
          throw new RuntimeFailure(runtimeError("unsupported", `'${method}' is not available in a task`));
        }
        const outcome = await env.store(request);
        if (!outcome.ok) throw new RuntimeFailure(outcome.error);
        return method === "kv.get" ? (outcome.value ?? null) : outcome.value;
      }
    }
  };

  const ask = async (question: pluginRuntime.Question): Promise<pluginRuntime.Answer> => {
    progress.flush();
    const answer = await env.ask({
      kind: "choice",
      title: question.title,
      message: question.message,
      choices: question.choices,
      ...(question.defaultChoice === undefined ? {} : { defaultChoice: question.defaultChoice }),
    });
    if (answer === undefined) throw new RuntimeFailure(runtimeError("cancelled", "The job was cancelled"));
    return { choice: answer.choice };
  };

  const fail = (message: string, reason: string): PluginTaskOutcome => ({
    status: "failed",
    error: domainError("PLUGIN_ERROR", message, { pluginId, reason }),
  });

  try {
    const hello = await peer.request(
      "lifecycle.hello",
      {
        hello: {
          hostVersion: job.hello.hostVersion,
          sdkVersions: job.hello.sdkVersions,
          capabilities: job.hello.capabilities,
          context: "task",
          pluginId,
        },
      },
      SANDBOX_HELLO_TIMEOUT_MS,
    );
    if (!hello.ok) return endedOr(fail(`The plugin could not start: ${hello.error.message}`, "loadFailed"));
    const reply = hello.value as pluginRuntime.HelloReply;
    const missing = missingCapabilities(job.hello, reply);
    if (missing.length > 0)
      return fail(`The plugin needs ${missing.join(", ")}, which tasks do not offer`, "handshake");
    if (env.signal.aborted) return { status: "cancelled" };
    const run = peer.start("tasks.run", (id) => ({
      call: { id, caller: job.caller },
      request: { taskId: job.task.taskName, input: job.task.input },
    }));
    const onAbort = () => peer.cancel(run.id);
    env.signal.addEventListener("abort", onAbort, { once: true });
    const done = await run.done;
    env.signal.removeEventListener("abort", onAbort);
    progress.flush();
    if (done.ok) return { status: "succeeded", output: done.value as pluginRuntime.TaskResult };
    if (done.error.code === "cancelled" || env.signal.aborted) return { status: "cancelled" };
    return endedOr({ status: "failed", error: fromRuntimeError(done.error, pluginId) });
  } finally {
    progress.stop();
    child.close();
    // A sandbox that does not end with its link is killed; the worker never waits on plugin code.
    const timer = env.setTimeout(() => child.kill("SIGKILL"), 2_000);
    await exited;
    env.clearTimeout(timer);
  }

  /** A failure caused by the sandbox ending (crash, protocol error) is reported as such. */
  function endedOr(outcome: PluginTaskOutcome): PluginTaskOutcome {
    if (protocolError !== undefined)
      return fail(`The plugin broke the protocol: ${protocolError}`, "protocolError");
    if (outcome.status === "failed" && ended) {
      return fail("The plugin process ended unexpectedly", "crashed");
    }
    return outcome;
  }
}

/** `job.progress` at most every {@link PROGRESS_INTERVAL_MS}; the last update is never lost. */
class ThrottledProgress {
  readonly #env: PluginTaskEnvironment;
  #latest: JobProgress | undefined;
  #sentAt = Number.NEGATIVE_INFINITY;
  #timer: unknown;

  constructor(env: PluginTaskEnvironment) {
    this.#env = env;
  }

  update(update: pluginRuntime.ProgressUpdate): void {
    this.#latest = {
      phase: update.phase ?? "working",
      bytesDone: update.bytesDone ?? 0,
      itemsDone: update.itemsDone ?? 0,
      ...(update.bytesTotal === undefined ? {} : { bytesTotal: update.bytesTotal }),
      ...(update.itemsTotal === undefined ? {} : { itemsTotal: update.itemsTotal }),
    };
    const wait = this.#sentAt + PROGRESS_INTERVAL_MS - this.#env.now();
    if (wait <= 0) {
      this.flush();
    } else {
      this.#timer ??= this.#env.setTimeout(() => {
        this.#timer = undefined;
        this.flush();
      }, wait);
    }
  }

  flush(): void {
    if (this.#latest === undefined) return;
    this.#env.progress(this.#latest);
    this.#latest = undefined;
    this.#sentAt = this.#env.now();
  }

  stop(): void {
    if (this.#timer !== undefined) this.#env.clearTimeout(this.#timer);
    this.#timer = undefined;
  }
}
