import type { Clock, RootRegistry } from "@fdash-app/application";
import type { WorkerJob } from "@fdash-app/contracts";
import { planFromDto } from "@fdash-app/core-api/wire";
import { domainError, type JobId, type RecordedOutcome, type StepRef } from "@fdash-app/domain";
import { executePlan } from "./executor/plan-executor.ts";
import type { ExecutionOutcome, ExecutionReporter } from "./executor/types.ts";
import { type PlanPluginSupport, withPlanPlugins } from "./plugin-sandbox/plan-plugins.ts";
import type { SandboxEnvironment } from "./plugin-sandbox/plan-sandboxes.ts";
import { receiveWriteFileContents, type TakeStream } from "./write-file-contents.ts";

export interface PlanJobEnvironment {
  readonly roots: RootRegistry;
  readonly recordedSteps: ReadonlyMap<StepRef, RecordedOutcome>;
  readonly signal: AbortSignal;
  readonly reporter: ExecutionReporter;
  readonly clock: Clock;
  /** How plugin sandboxes start; without it plugin steps and mounts fail as unsupported. */
  readonly sandboxes: Omit<SandboxEnvironment, "signal"> | undefined;
  /** Claims a binary stream of the supervisor: `writeFile` contents come on them (P-13). */
  readonly takeStream: TakeStream;
}

/**
 * A plan job in the worker: the plan executed with the plugins it needs (mounts it reads from,
 * plugin operations) in sandboxes of this worker. A bug is reported as a failure instead of the
 * worker dying silently, so the job shows why.
 */
export async function runPlanJob(
  job: Extract<WorkerJob, { kind: "plan" }>,
  env: PlanJobEnvironment,
): Promise<ExecutionOutcome> {
  const contents = await receiveWriteFileContents(job, env.takeStream);
  if (!contents.ok) return { status: "failed", result: {}, error: contents.error };
  const plan = planFromDto(job.plan, contents.value);
  if (!plan.ok) return { status: "failed", result: {}, error: plan.error };
  const run = (support?: PlanPluginSupport) =>
    executePlan({
      jobId: job.id as JobId,
      plan: plan.value,
      roots: env.roots,
      recordedSteps: env.recordedSteps,
      continues: job.attempt > 1,
      signal: env.signal,
      reporter: env.reporter,
      clock: env.clock,
      verifyChecksum: job.verifyCrossDeviceMoveWithChecksum,
      ...support,
    });
  try {
    if (job.plugins.length === 0 || env.sandboxes === undefined) return await run();
    return await withPlanPlugins(
      job,
      plan.value,
      env.roots,
      { ...env.sandboxes, clock: env.clock, signal: env.signal },
      run,
      (error): ExecutionOutcome =>
        error.code === "CANCELLED"
          ? { status: "cancelled", result: {} }
          : { status: "failed", result: {}, error },
    );
  } catch (error) {
    return {
      status: "failed",
      result: {},
      error: domainError("IO_ERROR", "The worker failed unexpectedly", { reason: String(error) }),
    };
  }
}
