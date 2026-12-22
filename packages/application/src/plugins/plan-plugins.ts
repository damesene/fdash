import {
  type DomainError,
  domainError,
  err,
  type Job,
  mountChain,
  ok,
  operationSources,
  operationTargets,
  type Plan,
  type Result,
} from "@fdash-app/domain";
import type { PluginOperationDeclaration, VfsProviderDeclaration } from "../plugins.ts";
import type { PluginHostSpec } from "../ports/plugin-host-pool.ts";
import type { PlanPlugin, PlanPluginsLaunch } from "../ports/worker-pool.ts";

/** The plugin manager as far as plan jobs need it. */
export interface PlanPluginDirectory {
  hostSpec(id: string): Result<PluginHostSpec, DomainError>;
  vfsProviders(): Promise<Result<readonly VfsProviderDeclaration[], DomainError>>;
  operations(): Promise<Result<readonly PluginOperationDeclaration[], DomainError>>;
}

/**
 * The plugins a plan job runs in its worker's sandboxes (ADR-0013): the providers of every mount
 * its paths lie in (copying out of an archive) and the plugins of its `pluginOperation` steps.
 * `undefined` for a plan without either. A plugin that is gone or disabled fails the job with
 * `PLUGIN_ERROR`, so it never runs half.
 */
export async function planPluginsLaunch(
  plugins: PlanPluginDirectory,
  job: Job,
): Promise<Result<PlanPluginsLaunch | undefined, DomainError>> {
  const plan = job.plan;
  if (plan === undefined) return ok(undefined);
  const providerIds = mountProvidersOf(plan);
  const operationPlugins = new Set(
    plan.operations.flatMap((operation) =>
      operation.type === "pluginOperation" ? [operation.pluginId] : [],
    ),
  );
  if (providerIds.size === 0 && operationPlugins.size === 0) return ok(undefined);
  const providers = await plugins.vfsProviders();
  if (!providers.ok) return providers;
  const operations = await plugins.operations();
  if (!operations.ok) return operations;
  const needed = new Set(operationPlugins);
  for (const providerId of providerIds) {
    const declaration = providers.value.find((candidate) => candidate.providerId === providerId);
    if (declaration === undefined) {
      return err(
        domainError("PLUGIN_ERROR", `No enabled plugin opens files with '${providerId}'`, {
          providerId,
          reason: "unavailable",
        }),
      );
    }
    needed.add(declaration.pluginId);
  }
  const launch: PlanPlugin[] = [];
  for (const pluginId of needed) {
    const spec = plugins.hostSpec(pluginId);
    if (!spec.ok) {
      return err(
        domainError("PLUGIN_ERROR", `The plugin '${pluginId}' is not available`, {
          pluginId,
          reason: spec.error.code === "NOT_FOUND" ? "removed" : "unavailable",
        }),
      );
    }
    launch.push({
      plugin: spec.value,
      providers: providers.value
        .filter((declaration) => declaration.pluginId === pluginId)
        .map((declaration) => declaration.providerId),
      operationOutputs: Object.fromEntries(
        operations.value
          .filter((declaration) => declaration.pluginId === pluginId)
          .map((declaration) => [declaration.operationId, declaration.output]),
      ),
    });
  }
  return ok({ plugins: launch, caller: { userId: job.ownerId, displayName: job.ownerId } });
}

/** Every provider a path of the plan is mounted through. */
function mountProvidersOf(plan: Plan): ReadonlySet<string> {
  const ids = new Set<string>();
  for (const operation of plan.operations) {
    for (const path of [...operationSources(operation), ...operationTargets(operation)]) {
      for (const mount of mountChain(path)) ids.add(mount.providerId);
    }
  }
  return ids;
}
