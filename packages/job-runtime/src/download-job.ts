import { toRuntimeSegment } from "@fdash-app/adapters-node";
import {
  type ByteSource,
  ByteSourceError,
  type Clock,
  type OutgoingBinaryStream,
  type RootRegistry,
  type VfsProvider,
} from "@fdash-app/application";
import type { pluginRuntime, WorkerJob } from "@fdash-app/contracts";
import { fromPathDto, fromSegmentDto } from "@fdash-app/core-api/wire";
import {
  type DomainError,
  domainError,
  err,
  type JobProgress,
  ok,
  type Result,
  type VfsPath,
} from "@fdash-app/domain";
import { ProgressTracker } from "./executor/progress-tracker.ts";
import type { ExecutionOutcome, OperationIo, PluginOperationStep } from "./executor/types.ts";
import type { DownloadOutput } from "./plugin-sandbox/operation-imports.ts";
import { type PlanPluginSupport, withPlanPlugins } from "./plugin-sandbox/plan-plugins.ts";
import type { SandboxEnvironment } from "./plugin-sandbox/plan-sandboxes.ts";

type DownloadJob = Extract<WorkerJob, { kind: "download" }>;

export interface DownloadJobEnvironment {
  readonly roots: RootRegistry;
  readonly signal: AbortSignal;
  readonly clock: Clock;
  readonly progress: (progress: JobProgress) => void;
  /** How plugin sandboxes start; without it the job fails as unsupported. */
  readonly sandboxes: Omit<SandboxEnvironment, "signal"> | undefined;
  /** Opens the stream of the file toward the supervisor and announces it (`download`). */
  readonly openDownload: () => OutgoingBinaryStream;
}

/**
 * A download job in the worker (ADR-0033): the plugin operation runs in a sandbox of this worker
 * with the job's items as its only readable inputs (mounted ones opened first, like a plan's), and
 * the one file it writes goes on a binary stream to the supervisor, which hands it to the browser.
 * Nothing is written to disk. Progress counts the bytes the plugin read against the totals it
 * reported.
 */
export async function runDownloadJob(
  job: DownloadJob,
  env: DownloadJobEnvironment,
): Promise<ExecutionOutcome> {
  const parsed = parseJob(job);
  if (!parsed.ok) return { status: "failed", result: {}, error: parsed.error };
  const { step, fileName } = parsed.value;
  if (env.sandboxes === undefined) {
    return failed(domainError("UNSUPPORTED", "This worker cannot run plugin operations"));
  }
  const tracker = new ProgressTracker(env.clock, env.progress);
  const outcome = (error: DomainError): ExecutionOutcome =>
    error.code === "CANCELLED" || env.signal.aborted ? { status: "cancelled", result: {} } : failed(error);
  try {
    return await withPlanPlugins(
      job,
      { operations: [step] },
      env.roots,
      { ...env.sandboxes, clock: env.clock, signal: env.signal },
      async (support) => {
        const ran = await runOperation(job, step, support, env, tracker, fileName);
        tracker.flush();
        return ran.ok ? { status: "succeeded", result: {} } : outcome(ran.error);
      },
      outcome,
    );
  } catch (error) {
    return failed(domainError("IO_ERROR", "The worker failed unexpectedly", { reason: String(error) }));
  }
}

function failed(error: DomainError): ExecutionOutcome {
  return { status: "failed", result: {}, error };
}

function parseJob(
  job: DownloadJob,
): Result<{ readonly step: PluginOperationStep; readonly fileName: pluginRuntime.PathSegment }, DomainError> {
  const inputs: VfsPath[] = [];
  for (const dto of job.operation.inputs) {
    const path = fromPathDto(dto);
    if (!path.ok) return path;
    inputs.push(path.value);
  }
  const name = fromSegmentDto(job.fileName);
  if (!name.ok) return name;
  return ok({
    step: {
      type: "pluginOperation",
      pluginId: job.operation.pluginId,
      operationId: job.operation.operationId,
      input: null,
      inputs,
      declaredOutputs: [],
    },
    fileName: toRuntimeSegment(name.value),
  });
}

async function runOperation(
  job: DownloadJob,
  step: PluginOperationStep,
  support: PlanPluginSupport,
  env: DownloadJobEnvironment,
  tracker: ProgressTracker,
  fileName: pluginRuntime.PathSegment,
): Promise<Result<void, DomainError>> {
  let totalsAdded = false;
  const io: OperationIo = {
    signal: env.signal,
    input: (path) => inputProvider(step, support, env.roots, path),
    mkdir: async () => err(domainError("UNSUPPORTED", "A download makes no folder")),
    begin: async () => err(domainError("UNSUPPORTED", "A download writes only its file")),
    progress: (update) => {
      if (totalsAdded || (update.bytesTotal === undefined && update.itemsTotal === undefined)) return;
      totalsAdded = true;
      tracker.startWorking(update.itemsTotal ?? 0, update.bytesTotal ?? 0);
    },
    inputBytes: (bytes) => tracker.addBytes(bytes),
  };
  const output: DownloadOutput = {
    path: { rootId: "", mounts: [], segments: [fileName] },
    sink: async () => ok((data) => sendFile(data, env, job.operation.pluginId)),
  };
  return support.plugins.run(step, io, output);
}

/** The provider of an input or a path below one; the plugin may read nothing else. */
function inputProvider(
  step: PluginOperationStep,
  support: PlanPluginSupport,
  roots: RootRegistry,
  path: VfsPath,
): Result<VfsProvider, DomainError> {
  if (!step.inputs.some((input) => input.contains(path))) {
    return err(
      domainError("PERMISSION_DENIED", "The operation may read only its inputs", { path: path.toString() }),
    );
  }
  if (path.mount === undefined) return roots.provider(path.rootId);
  const mounted = support.mounts.get(path.rootKey);
  return mounted === undefined
    ? err(domainError("UNSUPPORTED", "This job cannot open the archive this path is in"))
    : ok(mounted);
}

/**
 * The file's bytes to the supervisor, with backpressure: the stream ends when the plugin's output
 * ends and aborts when it fails or the job is cancelled.
 */
async function sendFile(
  data: ByteSource,
  env: DownloadJobEnvironment,
  pluginId: string,
): Promise<Result<void, DomainError>> {
  const stream = env.openDownload();
  try {
    for await (const chunk of data) {
      if (env.signal.aborted) throw new ByteSourceError(domainError("CANCELLED", "The job was cancelled"));
      await stream.write(chunk);
    }
    await stream.end();
    return ok();
  } catch (error) {
    stream.abort();
    if (error instanceof ByteSourceError) return err(error.error);
    return err(
      domainError("PLUGIN_ERROR", "The plugin failed while writing the file", {
        pluginId,
        reason: error instanceof Error ? error.message : String(error),
      }),
    );
  }
}
