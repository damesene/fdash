import type { WorkerJob, WorkerToSupervisor } from "@fdash-app/contracts";
import { errorToDto } from "@fdash-app/core-api/wire";
import { domainError } from "@fdash-app/domain";
import { type PluginTaskEnvironment, type PluginTaskOutcome, runPluginTask } from "./plugin-task-runner.ts";

type ResultMessage = Extract<WorkerToSupervisor, { type: "result" }>;

/**
 * Runs a plugin task and turns its outcome into the worker's `result` message: the plan and report
 * as the plugin returned them (the server validates and stores them), or why it failed. Without an
 * environment (a worker that cannot start sandboxes) the task fails as unsupported.
 */
export async function pluginTaskResult(
  job: Extract<WorkerJob, { kind: "pluginTask" }>,
  env: PluginTaskEnvironment | undefined,
): Promise<ResultMessage> {
  let outcome: PluginTaskOutcome;
  if (env === undefined) {
    outcome = {
      status: "failed",
      error: domainError("UNSUPPORTED", "This worker cannot start plugin sandboxes"),
    };
  } else {
    try {
      outcome = await runPluginTask(job, env);
    } catch (error) {
      // A bug: report it as a failure instead of dying silently, so the job shows why.
      outcome = {
        status: "failed",
        error: domainError("IO_ERROR", "The worker failed unexpectedly", { reason: String(error) }),
      };
    }
  }
  switch (outcome.status) {
    case "succeeded":
      return { type: "result", status: "succeeded", pluginOutput: outcome.output };
    case "cancelled":
      return { type: "result", status: "cancelled" };
    case "failed":
      return { type: "result", status: "failed", error: errorToDto(outcome.error) };
  }
}
