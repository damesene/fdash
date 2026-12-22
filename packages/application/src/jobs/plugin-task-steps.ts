import {
  type DomainError,
  type DownloadRun,
  domainError,
  err,
  type Job,
  type JobResult,
  type JobStatus,
  ok,
  type Result,
} from "@fdash-app/domain";
import type { PluginTaskSupport } from "../plugins/plugin-tasks.ts";
import type { PluginTaskOutput } from "../plugins.ts";
import type { Logger } from "../ports/logger.ts";
import type { DownloadLaunch, PlanPluginsLaunch, PluginTaskLaunch } from "../ports/worker-pool.ts";

/**
 * What a plugin task's worker needs before it starts (OQ-5): its plugin, readable roots and caller.
 * A task whose plugin changed version since it was started runs from the start with the new
 * version, saved on the job (`entry.job`). Other jobs need nothing.
 */
export async function preparePluginTask(
  entry: { job: Job },
  deps: { readonly pluginTasks?: PluginTaskSupport | undefined; readonly logger: Logger },
  save: (job: Job) => Promise<Result<void, DomainError>>,
): Promise<Result<PluginTaskLaunch | undefined, DomainError>> {
  const { job } = entry;
  if (job.kind !== "pluginTask") return ok(undefined);
  const support = deps.pluginTasks;
  if (support === undefined || job.task === undefined) {
    return err(domainError("UNSUPPORTED", "This fdash does not run plugin tasks", { jobId: job.id }));
  }
  const launch = await support.prepare(job);
  if (!launch.ok) return launch;
  const version = launch.value.plugin.version;
  if (version === job.task.pluginVersion) return ok(launch.value);
  deps.logger.info("A plugin task runs with another plugin version", {
    jobId: job.id,
    pluginId: job.task.pluginId,
    from: job.task.pluginVersion,
    to: version,
  });
  entry.job = { ...job, task: { ...job.task, pluginVersion: version } };
  const saved = await save(entry.job);
  return saved.ok ? ok(launch.value) : saved;
}

/**
 * The plugins a plan job needs in its worker (mounts it reads, plugin operations); without plugin
 * support the worker refuses such steps itself.
 */
export async function preparePlanPlugins(
  job: Job,
  deps: { readonly pluginTasks?: PluginTaskSupport | undefined },
): Promise<Result<PlanPluginsLaunch | undefined, DomainError>> {
  if ((job.kind !== "plan" && job.kind !== "download") || deps.pluginTasks === undefined)
    return ok(undefined);
  return deps.pluginTasks.preparePlan(job);
}

/**
 * What a download job's worker runs (ADR-0033): the plugins of its plan (`planned`: the job with
 * its one plugin operation as plan), its operation marked as the `download` output kind.
 */
export async function prepareDownload(
  planned: Job,
  run: DownloadRun,
  deps: { readonly pluginTasks?: PluginTaskSupport | undefined },
): Promise<Result<DownloadLaunch, DomainError>> {
  const launch = await preparePlanPlugins(planned, deps);
  if (!launch.ok) return launch;
  if (launch.value === undefined) {
    return err(
      domainError("UNSUPPORTED", "This fdash does not run plugin operations", { jobId: planned.id }),
    );
  }
  return ok({
    run,
    plugins: {
      ...launch.value,
      plugins: launch.value.plugins.map((plugin) =>
        plugin.plugin.pluginId === run.pluginId
          ? { ...plugin, operationOutputs: { ...plugin.operationOutputs, [run.operationId]: "download" } }
          : plugin,
      ),
    },
  });
}

/**
 * A succeeded plugin task's plan and report, checked and stored before the job counts as
 * succeeded; a failed check fails the job.
 */
export async function completePluginTask(
  job: Job,
  result: JobResult | undefined,
  output: PluginTaskOutput,
  pluginTasks: PluginTaskSupport,
): Promise<{ readonly job: Job; readonly to: JobStatus; readonly error?: DomainError }> {
  const completed = await pluginTasks.complete(job, output);
  if (!completed.ok) return { job, to: "failed", error: completed.error };
  return { job: { ...job, result: { ...result, ...completed.value } }, to: "succeeded" };
}
