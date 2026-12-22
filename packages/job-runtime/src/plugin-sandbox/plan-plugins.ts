import {
  type Clock,
  PluginMountFactory,
  type RootRegistry,
  RootResolver,
  type VfsProvider,
  type VfsProviderDeclaration,
} from "@fdash-app/application";
import type { WorkerJob } from "@fdash-app/contracts";
import {
  type DomainError,
  ok,
  operationSources,
  operationTargets,
  type Plan,
  type ProviderId,
  type Result,
  type UserId,
} from "@fdash-app/domain";
import { PlanSandboxes, type SandboxEnvironment } from "./plan-sandboxes.ts";

/** What sandboxes need of a job: its plugins and how to start them (a plan or a download job). */
type SandboxJob = Pick<Extract<WorkerJob, { kind: "plan" }>, "plugins" | "sandbox" | "hello" | "caller">;

/** What a job's executor gets from its plugins: opened mounts and the operation runner. */
export interface PlanPluginSupport {
  readonly mounts: ReadonlyMap<string, VfsProvider>;
  readonly plugins: PlanSandboxes;
}

/**
 * Runs `execute` with the plugins of a plan job (ADR-0013) or a download job (ADR-0033): every mounted root the plan reads
 * from is opened first through its provider in a sandbox (an archive inside an archive opens its
 * outer mount first), so a provider that cannot open fails the job before any file is written.
 * Mounts and sandboxes are closed afterwards, whatever the outcome.
 */
export async function withPlanPlugins<T>(
  job: SandboxJob,
  plan: Pick<Plan, "operations">,
  roots: RootRegistry,
  env: SandboxEnvironment & { readonly clock: Clock },
  execute: (support: PlanPluginSupport) => Promise<T>,
  failed: (error: DomainError) => T,
): Promise<T> {
  const sandboxes = new PlanSandboxes(job, env);
  const caller = job.caller ?? { userId: "owner", displayName: "owner" };
  const declarations: VfsProviderDeclaration[] = job.plugins.flatMap((plugin) =>
    (plugin.providers ?? []).map((providerId) => ({
      providerId: providerId as ProviderId,
      pluginId: plugin.id,
      label: providerId,
      extensions: [],
      signatures: [],
    })),
  );
  const resolver = new RootResolver({
    registry: roots,
    factory: new PluginMountFactory({
      plugins: { vfsProviders: () => Promise.resolve(ok(declarations)) },
      hosts: sandboxes,
      roots,
      caller: { id: caller.userId as UserId, displayName: caller.displayName },
    }),
    clock: env.clock,
    // Mounts live as long as the job; the resolver is disposed with it.
    idleGraceMs: Number.MAX_SAFE_INTEGER,
  });
  try {
    const mounts = await openMounts(plan, resolver);
    if (!mounts.ok) return failed(mounts.error);
    return await execute({ mounts: mounts.value, plugins: sandboxes });
  } finally {
    await resolver.dispose();
    await sandboxes.close();
  }
}

async function openMounts(
  plan: Pick<Plan, "operations">,
  resolver: RootResolver,
): Promise<Result<ReadonlyMap<string, VfsProvider>, DomainError>> {
  const mounts = new Map<string, VfsProvider>();
  for (const operation of plan.operations) {
    for (const path of [...operationSources(operation), ...operationTargets(operation)]) {
      for (let at = path; at.mount !== undefined; at = at.mount.source) {
        if (mounts.has(at.rootKey)) continue;
        const provider = await resolver.provider(at);
        if (!provider.ok) return provider;
        mounts.set(at.rootKey, provider.value);
      }
    }
  }
  return ok(mounts);
}
