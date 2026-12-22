import {
  createPlan,
  type DomainError,
  domainError,
  err,
  type Job,
  type JobResult,
  ok,
  type PlanId,
  type Result,
  type RootId,
  type UserIdentity,
} from "@fdash-app/domain";
import type {
  JobReport,
  PluginOperationDeclaration,
  PluginPlanDraft,
  PluginTaskOutput,
  PluginView,
} from "../plugins.ts";
import type { JobRepository } from "../ports/job-repository.ts";
import type { StoredPlan } from "../ports/plan-store.ts";
import type { PluginHostSpec } from "../ports/plugin-host-pool.ts";
import type { RootRegistry } from "../ports/root-registry.ts";
import type { PlanPluginsLaunch, PluginTaskLaunch } from "../ports/worker-pool.ts";
import type { JobDeps } from "../use-cases/job-deps.ts";
import { checkPlanAccess, checkPlanPaths, validateWithRoots } from "../use-cases/plan-checks.ts";
import { type PlanPluginDirectory, planPluginsLaunch } from "./plan-plugins.ts";

/** Most rows and columns of a plugin report (brief 8.6; the contract enforces the same). */
export const MAX_REPORT_ROWS = 10_000;
const MAX_REPORT_COLUMNS = 32;

/** What the `JobCoordinator` needs to run plugin tasks (M5 L3); implemented by {@link PluginTasks}. */
export interface PluginTaskSupport {
  /**
   * What the worker needs to run the task's plugin, or why it cannot run now (the plugin was
   * removed or is not enabled): the job then fails with that error.
   */
  prepare(job: Job): Promise<Result<PluginTaskLaunch, DomainError>>;
  /**
   * Validates and stores what a succeeded task returned: the plan as a pending plan for the
   * preview (`result.planId`), the report with the job (`result.report`). A plan that fails the
   * core's checks fails the job.
   */
  complete(job: Job, output: PluginTaskOutput): Promise<Result<JobResult, DomainError>>;
  /** Why an interrupted task cannot be resumed after a restart (its plugin is gone, OQ-5). */
  interruptedReason(job: Job): string | undefined;
  /** The plugins a plan job's mounts and plugin operations need; `undefined` when none. */
  preparePlan(job: Job): Promise<Result<PlanPluginsLaunch | undefined, DomainError>>;
}

/** The plugin manager as far as plugin tasks need it. */
export interface PluginTaskDirectory extends PlanPluginDirectory {
  hostSpec(id: string): Result<PluginHostSpec, DomainError>;
  get(id: string): Promise<Result<PluginView, DomainError>>;
  operations(): Promise<Result<readonly PluginOperationDeclaration[], DomainError>>;
}

export interface PluginTasksDeps extends Pick<JobDeps, "resolver" | "limits" | "access" | "plans" | "ids"> {
  readonly plugins: PluginTaskDirectory;
  readonly roots: RootRegistry;
  readonly jobs: JobRepository;
}

/**
 * Plugin tasks as jobs (brief 8.1, 8.5, ADR-0024): which plugin code a task runs and what it may
 * read, and what becomes of its result. The plugin never changes files: its plan is stored as a
 * pending plan that the user previews and confirms (`requiresConfirmation` is always true for
 * plugin plans), and only then the core runs it as an ordinary plan job.
 */
export class PluginTasks implements PluginTaskSupport {
  readonly #deps: PluginTasksDeps;

  constructor(deps: PluginTasksDeps) {
    this.#deps = deps;
  }

  async prepare(job: Job): Promise<Result<PluginTaskLaunch, DomainError>> {
    const task = job.task;
    if (task === undefined)
      return err(domainError("VALIDATION_ERROR", "The job has no task", { jobId: job.id }));
    const spec = this.#deps.plugins.hostSpec(task.pluginId);
    if (!spec.ok) {
      return err(
        spec.error.code === "NOT_FOUND"
          ? domainError("PLUGIN_ERROR", `The plugin '${task.pluginId}' is not installed`, {
              pluginId: task.pluginId,
              reason: "removed",
            })
          : spec.error,
      );
    }
    const view = await this.#deps.plugins.get(task.pluginId);
    if (!view.ok) return view;
    const readableRoots: RootId[] = [];
    if (view.value.permissions.fs === "read") {
      for (const root of this.#deps.roots.list()) {
        const rootId = root.path.rootId;
        const allowed = await this.#deps.access.check({ id: job.ownerId }, "read", { kind: "root", rootId });
        if (allowed.ok) readableRoots.push(rootId);
      }
    }
    return ok({
      plugin: spec.value,
      readableRoots,
      network: [...view.value.permissions.network],
      caller: { userId: job.ownerId, displayName: job.ownerId },
    });
  }

  async complete(job: Job, output: PluginTaskOutput): Promise<Result<JobResult, DomainError>> {
    const pluginId = job.task?.pluginId ?? "";
    let result: JobResult = {};
    if (output.report !== undefined) {
      const checked = checkReport(output.report);
      if (!checked.ok) return checked;
      const saved = await this.#deps.jobs.saveReport(job.id, output.report);
      if (!saved.ok) return saved;
      const { title } = output.report;
      result = {
        report:
          title === undefined
            ? { rows: output.report.rows.length }
            : { title, rows: output.report.rows.length },
      };
    }
    if (output.plan !== undefined) {
      const stored = await storePluginPlan(
        this.#deps,
        { id: job.ownerId, displayName: job.ownerId },
        pluginId,
        output.plan,
      );
      if (!stored.ok) return stored;
      result = { ...result, planId: stored.value.plan.id };
    }
    return ok(result);
  }

  preparePlan(job: Job): Promise<Result<PlanPluginsLaunch | undefined, DomainError>> {
    return planPluginsLaunch(this.#deps.plugins, job);
  }

  interruptedReason(job: Job): string | undefined {
    if (job.kind !== "pluginTask" || job.task === undefined) return undefined;
    const spec = this.#deps.plugins.hostSpec(job.task.pluginId);
    return !spec.ok && spec.error.code === "NOT_FOUND"
      ? `The plugin '${job.task.pluginId}' was removed`
      : undefined;
  }
}

/**
 * Turns a plan a plugin proposed into a pending plan of the user (brief 9): a new id, origin
 * `plugin` (so it always needs confirmation), the same access, validation and path checks as a
 * core plan.
 */
export async function storePluginPlan(
  deps: Pick<JobDeps, "resolver" | "limits" | "access" | "plans" | "ids"> & {
    readonly plugins?: Pick<PluginTaskDirectory, "operations">;
  },
  identity: UserIdentity,
  pluginId: string,
  draft: PluginPlanDraft,
): Promise<Result<StoredPlan, DomainError>> {
  const plan = createPlan({
    id: deps.ids.next() as PlanId,
    title: draft.title,
    origin: { kind: "plugin", pluginId },
    operations: draft.operations,
    conflictPolicy: draft.conflictPolicy,
  });
  const allowed = await checkPlanAccess(deps, identity, plan);
  if (!allowed.ok) return allowed;
  const valid = await validateWithRoots(deps, plan);
  if (!valid.ok) return valid;
  const paths = await checkPlanPaths(deps, valid.value);
  if (!paths.ok) return paths;
  return ok(await deps.plans.put(valid.value, identity.id));
}

function checkReport(report: JobReport): Result<void, DomainError> {
  if (report.rows.length > MAX_REPORT_ROWS) {
    return err(
      domainError("PLUGIN_ERROR", `A report may have at most ${MAX_REPORT_ROWS} rows`, {
        rows: report.rows.length,
      }),
    );
  }
  if (report.columns.length === 0 || report.columns.length > MAX_REPORT_COLUMNS) {
    return err(domainError("PLUGIN_ERROR", `A report has 1 to ${MAX_REPORT_COLUMNS} columns`));
  }
  return ok();
}
