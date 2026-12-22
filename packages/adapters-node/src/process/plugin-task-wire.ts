import type {
  PluginStoreAccess,
  PluginStoreRequest,
  PluginTaskOutput,
  WorkerStartRequest,
} from "@fdash-app/application";
import type {
  SupervisorToWorker,
  PluginTaskOutput as WirePluginTaskOutput,
  WorkerJob,
  WorkerRoot,
  WorkerToSupervisor,
} from "@fdash-app/contracts";
import { type DomainError, domainError, err, type Job, ok, type Result } from "@fdash-app/domain";
import { fromRuntimePlan, fromRuntimeReport, toRuntimeError } from "../plugins/runtime-mapping.ts";
import type { WorkerPluginTaskOptions } from "./worker-pool-options.ts";

/**
 * The supervisor's side of a plugin task (ADR-0024), kept apart from the plan job mechanics of
 * `SupervisedWorker`: the `start` job, the task's stored-data requests and its result.
 */

/** The `pluginTask` job a worker starts; `undefined` when the request is not a runnable task. */
export function pluginTaskWorkerJob(
  request: WorkerStartRequest,
  roots: readonly WorkerRoot[],
  sandbox: WorkerPluginTaskOptions | undefined,
): WorkerJob | undefined {
  const { job, pluginTask } = request;
  if (
    job.kind !== "pluginTask" ||
    job.task === undefined ||
    pluginTask === undefined ||
    sandbox === undefined
  ) {
    return undefined;
  }
  return {
    kind: "pluginTask",
    id: job.id,
    attempt: job.attempt,
    task: {
      pluginId: job.task.pluginId,
      taskName: job.task.taskName,
      // Plain JSON: the input came over HTTP as JSON and was stored as JSON.
      input: JSON.parse(JSON.stringify(job.task.input ?? null)) as never,
    },
    plugin: {
      id: pluginTask.plugin.pluginId,
      version: pluginTask.plugin.version,
      directory: pluginTask.plugin.location,
      serverEntry: pluginTask.plugin.serverEntry,
    },
    caller: { ...pluginTask.caller },
    roots: [...roots],
    network: [...pluginTask.network],
    sandbox: {
      entry: sandbox.sandboxEntry,
      runtimeArgs: [...sandbox.runtimeArgs],
      readPaths: [...sandbox.readPaths],
    },
    hello: {
      hostVersion: sandbox.hello.hostVersion,
      sdkVersions: [...sandbox.hello.sdkVersions],
      capabilities: [...sandbox.hello.capabilities],
    },
  };
}

/**
 * The plugin fields of a plan job (ADR-0013): the code of the plugins its mounts and plugin
 * operations need and how the worker starts their sandboxes (context `sandbox`).
 */
export function planPluginFields(
  request: WorkerStartRequest,
  sandbox: WorkerPluginTaskOptions | undefined,
): Pick<Extract<WorkerJob, { kind: "plan" }>, "plugins" | "sandbox" | "hello" | "caller"> {
  const launch = request.planPlugins;
  if (launch === undefined || sandbox === undefined) return { plugins: [] };
  return {
    plugins: launch.plugins.map(({ plugin, providers, operationOutputs }) => ({
      id: plugin.pluginId,
      version: plugin.version,
      directory: plugin.location,
      serverEntry: plugin.serverEntry,
      operationOutputs: { ...operationOutputs },
      providers: [...providers],
    })),
    sandbox: {
      entry: sandbox.sandboxEntry,
      runtimeArgs: [...sandbox.runtimeArgs],
      readPaths: [...sandbox.readPaths],
    },
    hello: {
      hostVersion: sandbox.hello.hostVersion,
      sdkVersions: [...sandbox.hello.sdkVersions],
      capabilities: [...sandbox.hello.capabilities],
    },
    caller: { ...launch.caller },
  };
}

type StoreRequestMessage = Extract<WorkerToSupervisor, { type: "storeRequest" }>;
type StoreResult = Extract<SupervisorToWorker, { type: "storeResult" }>;

/**
 * Serves a task's `kv` and `settings` request for the job's owner (ADR-0020); only the server
 * writes them (principle 5). The answer is sent when the store answers, unless the worker ended.
 */
export function serveStoreRequest(
  job: Job,
  message: StoreRequestMessage,
  store: PluginStoreAccess | undefined,
  reply: (message: SupervisorToWorker) => void,
): Result<void, DomainError> {
  if (job.task === undefined || store === undefined) {
    return err(domainError("PROTOCOL_ERROR", "Plugin data requests in a job without a plugin task"));
  }
  const { request, requestId } = message;
  const core: PluginStoreRequest =
    request.method === "kv.list"
      ? request.prefix === undefined
        ? { method: "kv.list", scope: request.scope }
        : { method: "kv.list", scope: request.scope, prefix: request.prefix }
      : request;
  void store.handle({ pluginId: job.task.pluginId, userId: job.ownerId }, core).then((result) => {
    if (result.ok) {
      // The store holds JSON values only.
      const value = JSON.parse(JSON.stringify(result.value ?? null)) as StoreResult["result"];
      reply({ type: "storeResult", requestId, result: value });
      return;
    }
    const { code, message: text } = toRuntimeError(result.error);
    reply({ type: "storeResult", requestId, error: { code, message: text } });
  });
  return ok();
}

/** A task's plan and report in core terms; invalid paths fail the job as the plugin's error. */
export function pluginOutputOf(
  job: Job,
  output: WirePluginTaskOutput,
): Result<PluginTaskOutput, DomainError> {
  const pluginId = job.task?.pluginId ?? "";
  const plan = output.plan === undefined ? undefined : fromRuntimePlan(output.plan, pluginId);
  if (plan !== undefined && !plan.ok) {
    return err(
      domainError("PLUGIN_ERROR", `The task returned an invalid plan: ${plan.error.message}`, { pluginId }),
    );
  }
  const report = output.report === undefined ? undefined : fromRuntimeReport(output.report, pluginId);
  if (report !== undefined && !report.ok) return report;
  return ok({
    ...(plan === undefined ? {} : { plan: plan.value }),
    ...(report === undefined ? {} : { report: report.value }),
  });
}
