import {
  createTemplateDraftJob,
  type DomainError,
  domainError,
  err,
  type JobId,
  ok,
  type Result,
  type UserIdentity,
} from "@fdash-app/domain";
import type { PluginOperationDeclaration, PluginPlanTemplate } from "../plugins.ts";
import type { JobDeps, JobView } from "./job-deps.ts";

/** What creating a plugin's waiting job needs. */
export type TemplateDraftDeps = Pick<JobDeps, "access" | "resolver" | "scheduler" | "ids" | "clock"> & {
  readonly plugins: {
    operations(): Promise<Result<readonly PluginOperationDeclaration[], DomainError>>;
  };
};

/**
 * A plugin command's `create-draft` (ADR-0027): checks the template as far as it can before a
 * target is known (the operations are ones the plugin declares, the caller may read every input
 * and the inputs exist) and stores it as a job waiting for Start. Outputs are checked at Start,
 * when the folder is known (`StartDraft`).
 */
export async function createTemplateDraft(
  deps: TemplateDraftDeps,
  identity: UserIdentity,
  plugin: { readonly id: string; readonly version: string; readonly commandId?: string },
  template: PluginPlanTemplate,
): Promise<Result<JobView, DomainError>> {
  const declared = await deps.plugins.operations();
  if (!declared.ok) return declared;
  for (const operation of template.operations) {
    const known = declared.value.some(
      (candidate) => candidate.pluginId === plugin.id && candidate.operationId === operation.operationId,
    );
    if (!known) {
      return err(
        domainError(
          "PLUGIN_ERROR",
          `Plugin '${plugin.id}' declares no operation '${operation.operationId}'`,
          {
            pluginId: plugin.id,
          },
        ),
      );
    }
  }
  for (const path of template.operations.flatMap((operation) => operation.inputs)) {
    const readable = await deps.access.check(identity, "read", { kind: "path", path });
    if (!readable.ok) return readable;
    const provider = await deps.resolver.provider(path);
    if (!provider.ok) return provider;
    const entry = await provider.value.stat(path);
    if (!entry.ok) return entry;
  }
  const job = createTemplateDraftJob({
    id: deps.ids.next() as JobId,
    ownerId: identity.id,
    pluginId: plugin.id,
    pluginVersion: plugin.version,
    ...(plugin.commandId === undefined ? {} : { commandId: plugin.commandId }),
    title: template.title,
    operations: template.operations,
    conflictPolicy: template.conflictPolicy,
    now: deps.clock.now(),
  });
  if (!job.ok) return job;
  const created = await deps.scheduler.createDraft(job.value);
  return created.ok ? ok({ job: created.value }) : created;
}
