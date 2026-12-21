import {
  createPlan,
  createPlanJob,
  type JobId,
  OWNER_IDENTITY,
  type PlanId,
  stepRef,
  type UserId,
  unwrap,
} from "@fdash/domain";
import { describe, expect, it } from "vitest";
import { ListRoots } from "../use-cases/list-roots.ts";
import { FakeClock } from "./fake-clock.ts";
import { FakeIdentityProvider } from "./fake-identity-provider.ts";
import { FixedAccessPolicy } from "./fixed-access-policy.ts";
import { InMemoryJobRepository } from "./in-memory-job-repository.ts";
import { InMemoryPlanStore } from "./in-memory-plan-store.ts";
import { InMemoryRootRegistry } from "./in-memory-root-registry.ts";
import {
  InMemoryTabSetRepository,
  InMemoryUserSettingsRepository,
} from "./in-memory-settings-repositories.ts";
import { InMemoryVfs } from "./in-memory-vfs.ts";

const alice = "alice" as UserId;
const bob = "bob" as UserId;
const plan = createPlan({
  id: "p1" as PlanId,
  title: "t",
  origin: { kind: "core" },
  operations: [],
  conflictPolicy: "ask",
});

describe("InMemoryPlanStore", () => {
  it("isolates owners and expires after the TTL since last access", async () => {
    const clock = new FakeClock(0);
    const store = new InMemoryPlanStore(clock, 1000);
    await store.put(plan, alice);
    expect((await store.get(plan.id, bob)).ok).toBe(false);
    clock.advance(900);
    expect((await store.get(plan.id, alice)).ok).toBe(true);
    clock.advance(900);
    expect((await store.get(plan.id, alice)).ok).toBe(true);
    clock.advance(1001);
    const expired = await store.get(plan.id, alice);
    expect(expired.ok ? undefined : expired.error.code).toBe("PLAN_EXPIRED");
  });
});

describe("InMemoryJobRepository", () => {
  it("filters by owner and status, newest first, and resumes by completed refs", async () => {
    const repo = new InMemoryJobRepository();
    const a = createPlanJob({ id: "j1" as JobId, ownerId: alice, plan, now: 1 });
    const b = createPlanJob({ id: "j2" as JobId, ownerId: bob, plan, now: 2 });
    const c = createPlanJob({ id: "j3" as JobId, ownerId: alice, plan, now: 3 });
    for (const job of [a, b, c]) await repo.save(job);
    expect(unwrap(await repo.list({ owner: { id: alice } })).map((j) => j.id)).toEqual(["j3", "j1"]);
    expect(unwrap(await repo.list({ owner: "all", statuses: ["running"] }))).toEqual([]);
    await repo.saveSteps(a.id, [
      { seq: 1, operationIndex: 0, ref: stepRef(0, []), status: "done", bytes: 1 },
      { seq: 2, operationIndex: 1, ref: stepRef(1, []), status: "failed", bytes: 0, errorCode: "IO_ERROR" },
    ]);
    expect([...unwrap(await repo.completedStepRefs(a.id))]).toEqual(["0:"]);
  });

  it("prunes old finished jobs only, never drafts", async () => {
    const repo = new InMemoryJobRepository();
    const finished = {
      ...createPlanJob({ id: "j1" as JobId, ownerId: alice, plan, now: 1 }),
      status: "succeeded" as const,
      finishedAt: 10,
    };
    const recent = { ...finished, id: "j2" as JobId, finishedAt: 100 };
    const queued = createPlanJob({ id: "j3" as JobId, ownerId: alice, plan, now: 1 });
    const { plan: _plan, ...noPlan } = queued;
    const draft = {
      ...noPlan,
      id: "j4" as JobId,
      status: "draft" as const,
      draft: { kind: "transfer" as const, mode: "copy" as const, sources: [] },
    };
    for (const job of [finished, recent, queued, draft]) await repo.save(job);
    expect(unwrap(await repo.prune({ finishedBefore: 50 }))).toBe(1);
    expect(
      unwrap(await repo.list({ owner: "all" }))
        .map((j) => j.id)
        .sort(),
    ).toEqual(["j2", "j3", "j4"]);
  });
});

describe("InMemoryTabSetRepository", () => {
  it("hides tab sets of other users", async () => {
    const repo = new InMemoryTabSetRepository();
    await repo.save(alice, { id: "t", ownerId: alice, name: "x", panels: [[], []], updatedAt: 1 }, undefined);
    expect(unwrap(await repo.list(bob))).toEqual([]);
    expect((await repo.delete(bob, "t", 1)).ok).toBe(false);
    expect(
      (await repo.save(bob, { id: "t", ownerId: bob, name: "y", panels: [[], []], updatedAt: 2 }, 1)).ok,
    ).toBe(false);
  });

  it("refuses a change based on an outdated revision (two devices)", async () => {
    const repo = new InMemoryTabSetRepository();
    const set = { id: "t", ownerId: alice, name: "x", panels: [[], []] as const, updatedAt: 1 };
    expect(unwrap(await repo.save(alice, set, undefined)).revision).toBe(1);
    expect(unwrap(await repo.save(alice, { ...set, name: "laptop" }, 1)).revision).toBe(2);
    const phone = await repo.save(alice, { ...set, name: "phone" }, 1);
    expect(!phone.ok && phone.error).toMatchObject({ code: "CONFLICT", details: { currentRevision: 2 } });
    expect((await repo.save(alice, set, undefined)).ok).toBe(false);
    expect((await repo.delete(alice, "t", 1)).ok).toBe(false);
    expect((await repo.delete(alice, "t", 2)).ok).toBe(true);
  });

  it("never repeats a revision when a set is deleted and created again", async () => {
    const repo = new InMemoryTabSetRepository();
    const set = { id: "t", ownerId: alice, name: "x", panels: [[], []] as const, updatedAt: 1 };
    unwrap(await repo.save(alice, set, undefined));
    unwrap(await repo.delete(alice, "t", 1));
    expect(unwrap(await repo.save(alice, set, undefined)).revision).toBe(2);
    const stale = await repo.save(alice, { ...set, name: "stale" }, 1);
    expect(!stale.ok && stale.error.code).toBe("CONFLICT");
  });
});

describe("InMemoryUserSettingsRepository", () => {
  it("starts at revision 0 and refuses a patch based on an outdated revision", async () => {
    const repo = new InMemoryUserSettingsRepository();
    expect(unwrap(await repo.get(alice)).revision).toBe(0);
    expect(unwrap(await repo.update(alice, { theme: "dark" }, 0))).toMatchObject({
      revision: 1,
      value: { theme: "dark" },
    });
    const stale = await repo.update(alice, { theme: "light" }, 0);
    expect(!stale.ok && stale.error.code).toBe("CONFLICT");
    expect(unwrap(await repo.get(alice)).value.theme).toBe("dark");
  });
});

describe("FakeIdentityProvider", () => {
  it("acts as the user named in x-test-user, else the owner", async () => {
    const provider = new FakeIdentityProvider();
    expect(unwrap(await provider.identify({ headers: {} }))).toEqual(OWNER_IDENTITY);
    expect(unwrap(await provider.identify({ headers: { "x-test-user": ["bob"] } })).id).toBe("bob");
  });

  it("rejects ambiguous or invalid user headers, as the port requires", async () => {
    const provider = new FakeIdentityProvider();
    expect((await provider.identify({ headers: { "x-test-user": ["a", "b"] } })).ok).toBe(false);
    expect((await provider.identify({ headers: { "x-test-user": ["jane.doe"] } })).ok).toBe(false);
  });
});

describe("ListRoots", () => {
  it("returns the readable roots in configuration order with capabilities", async () => {
    const clock = new FakeClock();
    const registry = new InMemoryRootRegistry(
      [
        new InMemoryVfs({ rootId: "media" as never, clock }),
        new InMemoryVfs({ rootId: "backup" as never, clock, capabilities: { writable: false } }),
      ],
      { media: "Media" },
    );
    const access = new FixedAccessPolicy("allow");
    const roots = await new ListRoots({ roots: registry, access }).execute(OWNER_IDENTITY);
    expect(access.checks.map((check) => check.resource)).toEqual([
      { kind: "root", rootId: "media" },
      { kind: "root", rootId: "backup" },
    ]);
    expect(roots.map((r) => [r.path.rootId, r.label, r.capabilities.writable])).toEqual([
      ["media", "Media", true],
      ["backup", "backup", false],
    ]);
  });
});
