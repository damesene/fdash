import {
  createPlan,
  createPlanJob,
  type JobId,
  type JobStatus,
  OWNER_IDENTITY,
  type PlanId,
  unwrap,
  VfsPath,
} from "@fdash/domain";
import { describe, expect, it } from "vitest";
import { RootResolver } from "../mounts/root-resolver.ts";
import { FakeClock } from "../testing/fake-clock.ts";
import { FixedAccessPolicy } from "../testing/fixed-access-policy.ts";
import { InMemoryRootRegistry } from "../testing/in-memory-root-registry.ts";
import { InMemoryUserSettingsRepository } from "../testing/in-memory-settings-repositories.ts";
import { InMemoryVfs } from "../testing/in-memory-vfs.ts";
import { jobTestDeps } from "../testing/job-test-deps.ts";
import { createUseCases, type UseCases } from "./use-cases.ts";

/**
 * A3: no use case acts without asking the AccessPolicy. Every use case from `createUseCases` must
 * have a probe here (the first test fails otherwise); each probe runs it under a deny-all policy and
 * asserts it was refused or showed nothing, and that the policy was asked.
 */

type Probe = (useCases: UseCases) => Promise<"denied" | "nothingVisible" | "allowed">;

const file = unwrap(VfsPath.parseText("media:/docs/a.txt"));
const denied = (result: { readonly ok: boolean }) => (result.ok ? "allowed" : "denied");
const SEEDED_PLAN = "plan-seeded" as PlanId;
const RUNNING_JOB = "job-running";
const INTERRUPTED_JOB = "job-interrupted";
const FINISHED_JOB = "job-finished";

const PROBES: Record<keyof UseCases, Probe> = {
  listRoots: async (useCases) =>
    (await useCases.listRoots.execute(OWNER_IDENTITY)).length === 0 ? "nothingVisible" : "allowed",
  getRoot: async (useCases) => denied(await useCases.getRoot.execute(OWNER_IDENTITY, file)),
  listDirectory: async (useCases) =>
    denied(await useCases.listDirectory.execute(OWNER_IDENTITY, file.rootPath, { showHidden: true })),
  statEntry: async (useCases) => denied(await useCases.statEntry.execute(OWNER_IDENTITY, file)),
  readContent: async (useCases) => denied(await useCases.readContent.execute(OWNER_IDENTITY, file)),
  getSettings: async (useCases) => denied(await useCases.getSettings.execute(OWNER_IDENTITY)),
  updateSettings: async (useCases) =>
    denied(await useCases.updateSettings.execute(OWNER_IDENTITY, { showHidden: true }, 0)),
  preparePlan: async (useCases) =>
    denied(await useCases.preparePlan.execute(OWNER_IDENTITY, { kind: "delete", paths: [file] })),
  getPlan: async (useCases) => denied(await useCases.getPlan.execute(OWNER_IDENTITY, SEEDED_PLAN)),
  discardPlan: async (useCases) => denied(await useCases.discardPlan.execute(OWNER_IDENTITY, SEEDED_PLAN)),
  submitPlan: async (useCases) => denied(await useCases.submitPlan.execute(OWNER_IDENTITY, SEEDED_PLAN)),
  listJobs: async (useCases) => {
    const listed = await useCases.listJobs.execute(OWNER_IDENTITY);
    if (!listed.ok) return "denied";
    return listed.value.length === 0 ? "nothingVisible" : "allowed";
  },
  getJob: async (useCases) => denied(await useCases.getJob.execute(OWNER_IDENTITY, RUNNING_JOB as JobId)),
  cancelJob: async (useCases) =>
    denied(await useCases.cancelJob.execute(OWNER_IDENTITY, RUNNING_JOB as JobId)),
  answerJob: async (useCases) =>
    denied(
      await useCases.answerJob.execute(OWNER_IDENTITY, RUNNING_JOB as JobId, {
        questionId: "q",
        resolution: "skip",
        applyToAll: false,
      }),
    ),
  resumeJob: async (useCases) =>
    denied(await useCases.resumeJob.execute(OWNER_IDENTITY, INTERRUPTED_JOB as JobId)),
  uploadFile: async (useCases) =>
    denied(
      await useCases.uploadFile.execute(OWNER_IDENTITY, {
        dir: VfsPath.fromSegments("media" as never, []),
        name: "u.txt" as never,
        data: (async function* () {
          yield new Uint8Array([1]);
        })(),
        conflict: "fail",
      }),
    ),
  discardJob: async (useCases) =>
    denied(await useCases.discardJob.execute(OWNER_IDENTITY, FINISHED_JOB as JobId)),
};

function build(decision: "allow" | "deny") {
  const clock = new FakeClock();
  const access = new FixedAccessPolicy(decision);
  const roots = new InMemoryRootRegistry([
    new InMemoryVfs({ rootId: "media" as never, clock }).seedFile("/docs/a.txt", "a"),
    new InMemoryVfs({ rootId: "backup" as never, clock }),
  ]);
  const resolver = new RootResolver({ registry: roots, clock, idleGraceMs: 1000 });
  const jobDeps = jobTestDeps(clock);
  const plan = createPlan({
    id: SEEDED_PLAN,
    title: "Delete",
    origin: { kind: "core" },
    operations: [{ type: "delete", path: file }],
    conflictPolicy: "skip",
  });
  void jobDeps.plans.put(plan, OWNER_IDENTITY.id);
  const seeded = (id: string, status: JobStatus) =>
    void jobDeps.jobs.save({
      ...createPlanJob({ id: id as JobId, ownerId: OWNER_IDENTITY.id, plan, now: 0 }),
      status,
    });
  seeded(RUNNING_JOB, "running");
  seeded(INTERRUPTED_JOB, "interrupted");
  seeded(FINISHED_JOB, "succeeded");
  return {
    access,
    useCases: createUseCases({
      roots,
      resolver,
      access,
      settings: new InMemoryUserSettingsRepository(),
      ...jobDeps,
    }),
  };
}

describe("access policy coverage", () => {
  it("has a probe for every use case", () => {
    expect(Object.keys(build("allow").useCases).sort()).toEqual(Object.keys(PROBES).sort());
  });

  it.each(Object.entries(PROBES))(
    "%s refuses or hides everything under a deny-all policy",
    async (_name, probe) => {
      const { access, useCases } = build("deny");
      expect(await probe(useCases)).not.toBe("allowed");
      expect(access.checks.length).toBeGreaterThan(0);
    },
  );

  it.each(Object.entries(PROBES))("%s works under the v1 allow-all policy", async (_name, probe) => {
    const { access, useCases } = build("allow");
    expect(await probe(useCases)).toBe("allowed");
    expect(access.checks.length).toBeGreaterThan(0);
  });
});
