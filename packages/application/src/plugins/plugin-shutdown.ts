import {
  type DomainError,
  type Job,
  mountChain,
  operationSources,
  operationTargets,
  type Result,
  type VfsPath,
} from "@fdash-app/domain";
import type { DownloadScheduler } from "../ports/download-scheduler.ts";
import type { EventPublisher } from "../ports/event-publisher.ts";
import type { JobRepository } from "../ports/job-repository.ts";
import type { JobScheduler } from "../ports/job-scheduler.ts";
import type { Logger } from "../ports/logger.ts";
import type { PluginDirectory } from "./plugin-host-coordinator.ts";

/** What stopping a plugin's work needs. */
export interface PluginShutdownDeps {
  readonly jobs: JobRepository;
  readonly scheduler: Pick<JobScheduler, "cancel">;
  /** Stops a plugin's host process (`PluginHostCoordinator`). */
  readonly pluginHosts: { stop(pluginId: string): Promise<void> };
  /** Open mounts; a stopped plugin's mounts close (`RootResolver`). */
  readonly resolver?: { closeMountsOf(pluginId: string): Promise<readonly VfsPath[]> };
  readonly events?: EventPublisher;
  /** Download jobs hold what they run in memory (ADR-0033); without it they are not looked at. */
  readonly downloads?: Pick<DownloadScheduler, "planned">;
}

/**
 * Everything of a plugin that can no longer run stops (brief 8.4 "Disable"): its active jobs are
 * cancelled (tasks, and plan and download jobs that run its operations or read its mounts), its
 * mounts close (tabs showing them leave, `mounts.closed`) and its host stops. The one place for a
 * disable on request, an auto-disable after crashes and a plugin failed at its handshake (M5-6).
 */
export async function stopPluginWork(deps: PluginShutdownDeps, pluginId: string): Promise<void> {
  const active = await deps.jobs.list({ owner: "all", statuses: ["queued", "running", "waitingInput"] });
  for (const job of active.ok ? active.value : []) {
    const planned = job.kind === "download" ? (deps.downloads?.planned(job) ?? job) : job;
    if (jobUsesPlugin(planned, pluginId)) await deps.scheduler.cancel(job.id);
  }
  const closed = (await deps.resolver?.closeMountsOf(pluginId)) ?? [];
  if (closed.length > 0) {
    deps.events?.publish({ type: "mounts.closed", roots: closed, reason: "pluginUnavailable" });
  }
  await deps.pluginHosts.stop(pluginId);
}

/** Whether a job runs the plugin's code: its task, an operation of it, or a path in its mounts. */
function jobUsesPlugin(job: Job, pluginId: string): boolean {
  if (job.task?.pluginId === pluginId) return true;
  const providerPrefix = `${pluginId}.`;
  return (job.plan?.operations ?? []).some(
    (operation) =>
      (operation.type === "pluginOperation" && operation.pluginId === pluginId) ||
      [...operationSources(operation), ...operationTargets(operation)].some((path) =>
        mountChain(path).some((mount) => mount.providerId.startsWith(providerPrefix)),
      ),
  );
}

/**
 * The plugin directory the host coordinator reports to, with the plugin's work stopped after an
 * auto-disable or a handshake failure, as after a disable on request (M5-6). The new status is
 * stored when the answer comes; the work stops in the background. The coordinator reports from
 * inside a plugin call, and the caller may hold what stopping waits for: the job coordinator's
 * chain (a finished task's plan is checked on it) or the opening of the mount to close.
 */
export function stoppingPluginDirectory(
  plugins: PluginDirectory,
  shutdown: () => PluginShutdownDeps,
  logger: Pick<Logger, "error">,
): PluginDirectory {
  const stopWork = async (pluginId: string): Promise<void> => {
    try {
      await stopPluginWork(shutdown(), pluginId);
    } catch (error) {
      logger.error("Could not stop a plugin's work", { pluginId, error: String(error) });
    }
  };
  const after = <T>(pluginId: string, changed: Result<T, DomainError>) => {
    if (changed.ok) void stopWork(pluginId);
    return changed;
  };
  return {
    hostSpec: (id) => plugins.hostSpec(id),
    autoDisable: async (id, reason, crashCount) =>
      after(id, await plugins.autoDisable(id, reason, crashCount)),
    fail: async (id, reason) => after(id, await plugins.fail(id, reason)),
  };
}
