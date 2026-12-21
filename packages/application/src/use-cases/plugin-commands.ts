import {
  createPluginTaskJob,
  type DomainError,
  domainError,
  err,
  type JobId,
  ok,
  type Result,
  type UserIdentity,
  type VfsPath,
} from "@fdash/domain";
import { storePluginPlan } from "../plugins/plugin-tasks.ts";
import type { PluginCommandContext, PluginOperationDeclaration, PluginView } from "../plugins.ts";
import type { StoredPlan } from "../ports/plan-store.ts";
import type { PluginGuestCall, PluginGuestResults } from "../ports/plugin-host-pool.ts";
import type { JobDeps, JobView } from "./job-deps.ts";

/** What the client does after a plugin command (brief 8.5), with the core's part already done. */
export type PluginCommandOutcome =
  | { readonly type: "none" }
  | { readonly type: "message"; readonly level: "info" | "warning" | "error"; readonly text: string }
  /** The task was started as a job. */
  | { readonly type: "task"; readonly job: JobView }
  /** The plan was validated and stored; the client shows the preview and submits it. */
  | { readonly type: "plan"; readonly plan: StoredPlan }
  | { readonly type: "openPath"; readonly path: VfsPath };

/** Calls into plugin code (`PluginHostCoordinator`). */
export interface PluginCaller {
  call<C extends PluginGuestCall>(
    pluginId: string,
    call: C,
    caller: UserIdentity,
  ): Promise<Result<PluginGuestResults[C["method"]], DomainError>>;
}

export interface PluginCommandDeps extends JobDeps {
  readonly plugins: {
    get(id: string): Promise<Result<PluginView, DomainError>>;
    operations(): Promise<Result<readonly PluginOperationDeclaration[], DomainError>>;
  };
  readonly pluginHosts: PluginCaller;
}

/**
 * Runs a command a plugin contributes (brief 8.5, 9 `POST /plugins/:id/commands/:commandId`) and
 * does the core's part of its action: a task becomes a queued `pluginTask` job, a plan is checked
 * and stored for the preview (never run without the user's confirmation), a path to open must be
 * readable. Only enabled plugins and commands their manifest declares can run.
 */
export class InvokePluginCommand {
  readonly #deps: PluginCommandDeps;

  constructor(deps: PluginCommandDeps) {
    this.#deps = deps;
  }

  async execute(
    identity: UserIdentity,
    pluginId: string,
    commandId: string,
    context: PluginCommandContext,
  ): Promise<Result<PluginCommandOutcome, DomainError>> {
    const allowed = await this.#deps.access.check(identity, "control", { kind: "plugin", pluginId });
    if (!allowed.ok) return allowed;
    for (const path of context.selection) {
      const readable = await this.#deps.access.check(identity, "read", { kind: "path", path });
      if (!readable.ok) return readable;
    }
    const plugin = await this.#deps.plugins.get(pluginId);
    if (!plugin.ok) return plugin;
    if (plugin.value.status !== "enabled") {
      return err(
        domainError("PLUGIN_ERROR", `Plugin '${pluginId}' is not enabled`, {
          pluginId,
          status: plugin.value.status,
        }),
      );
    }
    if (!plugin.value.commands.some((command) => command.id === commandId)) {
      return err(
        domainError("NOT_FOUND", `Plugin '${pluginId}' has no command '${commandId}'`, { pluginId }),
      );
    }
    const action = await this.#deps.pluginHosts.call(
      pluginId,
      { method: "commands.invoke", commandId, context },
      identity,
    );
    if (!action.ok) return action;
    const value = action.value;
    switch (value.type) {
      case "none":
        return ok({ type: "none" });
      case "showMessage":
        return ok({ type: "message", level: value.level, text: value.text });
      case "openPath": {
        const readable = await this.#deps.access.check(identity, "read", { kind: "path", path: value.path });
        return readable.ok ? ok({ type: "openPath", path: value.path }) : readable;
      }
      case "openForm":
        return err(
          domainError("UNSUPPORTED", "This fdash cannot show plugin forms yet", {
            pluginId,
            reason: "forms",
          }),
        );
      case "submitPlan": {
        const stored = await storePluginPlan(this.#deps, identity, pluginId, value.plan);
        return stored.ok ? ok({ type: "plan", plan: stored.value }) : stored;
      }
      case "startTask": {
        const job = createPluginTaskJob({
          id: this.#deps.ids.next() as JobId,
          ownerId: identity.id,
          task: { pluginId, taskName: value.taskId, input: value.input, pluginVersion: plugin.value.version },
          label: value.label ?? `${plugin.value.name}: ${value.taskId}`,
          now: this.#deps.clock.now(),
        });
        const submitted = await this.#deps.scheduler.submit(job);
        return submitted.ok ? ok({ type: "task", job: { job: submitted.value } }) : submitted;
      }
    }
  }
}

/** The report a plugin task produced (brief 8.6), for its owner only. */
export class GetJobReport {
  readonly #deps: Pick<JobDeps, "access" | "jobs">;

  constructor(deps: Pick<JobDeps, "access" | "jobs">) {
    this.#deps = deps;
  }

  async execute(identity: UserIdentity, id: JobId) {
    const job = await this.#deps.jobs.get(id);
    if (!job.ok) return job;
    const allowed = await this.#deps.access.check(identity, "read", {
      kind: "job",
      jobId: id,
      ownerId: job.value.ownerId,
    });
    if (!allowed.ok) return allowed;
    if (job.value.ownerId !== identity.id)
      return err(domainError("NOT_FOUND", "Job not found", { jobId: id }));
    return this.#deps.jobs.report(id);
  }
}
