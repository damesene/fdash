import type { Clock } from "@fdash-app/application";
import { createPlan, type Plan, type PlanId, type UserId, unwrap, VfsPath } from "@fdash-app/domain";
import { describe, expect, it } from "vitest";
import { estimatePlanBytes, MemoryPlanStore } from "./memory-plan-store.ts";

const alice = "alice" as UserId;
const bob = "bob" as UserId;

function plan(id: string, contentBytes = 0): Plan {
  return createPlan({
    id: id as PlanId,
    title: id,
    origin: { kind: "core" },
    operations: [
      contentBytes === 0
        ? { type: "delete", path: unwrap(VfsPath.parseText("/media/a")) }
        : {
            type: "writeFile",
            path: unwrap(VfsPath.parseText("/media/a.nfo")),
            content: new Uint8Array(contentBytes),
          },
    ],
    conflictPolicy: "ask",
  });
}

function setup(options: { maxPerUser?: number; maxTotalBytes?: number } = {}) {
  let now = 1_000;
  const clock: Clock = { now: () => now };
  const store = new MemoryPlanStore({
    clock,
    ttlMs: 100,
    maxPerUser: options.maxPerUser ?? 10,
    maxTotalBytes: options.maxTotalBytes ?? 1_000_000,
  });
  return { store, advance: (ms: number) => (now += ms) };
}

const has = async (store: MemoryPlanStore, id: string, owner = alice) =>
  (await store.get(id as PlanId, owner)).ok;

describe("MemoryPlanStore", () => {
  it("shows a plan only to its owner and expires it after the TTL from the last access", async () => {
    const { store, advance } = setup();
    expect((await store.put(plan("p1"), alice)).expiresAt).toBe(1_100);
    expect(await has(store, "p1", bob)).toBe(false);
    advance(90);
    expect(unwrap(await store.get("p1" as PlanId, alice)).expiresAt).toBe(1_190);
    advance(90);
    expect(await has(store, "p1")).toBe(true);
    advance(101);
    const expired = await store.get("p1" as PlanId, alice);
    expect(!expired.ok && expired.error.code).toBe("PLAN_EXPIRED");
    expect(store.totalBytes).toBe(0);
  });

  it("evicts the user's least recently used plan beyond the per-user cap, not other users' plans", async () => {
    const { store } = setup({ maxPerUser: 2 });
    await store.put(plan("a1"), alice);
    await store.put(plan("b1"), bob);
    await store.put(plan("a2"), alice);
    await store.get("a1" as PlanId, alice);
    await store.put(plan("a3"), alice);
    expect(await has(store, "a2")).toBe(false);
    expect(await has(store, "a1")).toBe(true);
    expect(await has(store, "a3")).toBe(true);
    expect(await has(store, "b1", bob)).toBe(true);
  });

  it("evicts least recently used plans of anyone beyond the total size, keeping the new one", async () => {
    const one = estimatePlanBytes(plan("xx", 400));
    const { store } = setup({ maxTotalBytes: one * 2 });
    await store.put(plan("b1", 400), bob);
    await store.put(plan("a1", 400), alice);
    await store.put(plan("a2", 400), alice);
    expect(await has(store, "b1", bob)).toBe(false);
    expect(await has(store, "a1")).toBe(true);
    expect(await has(store, "a2")).toBe(true);
    expect(store.totalBytes).toBe(one * 2);
    await store.put(plan("big", 10_000), alice);
    expect(await has(store, "big")).toBe(true);
    expect(await has(store, "a2")).toBe(false);
  });

  it("deletes only the owner's plan and sweeps expired ones", async () => {
    const { store, advance } = setup();
    await store.put(plan("p1"), alice);
    await store.put(plan("p2"), alice);
    await store.delete("p1" as PlanId, bob);
    expect(await has(store, "p1")).toBe(true);
    await store.delete("p1" as PlanId, alice);
    expect(await has(store, "p1")).toBe(false);
    advance(50);
    await store.put(plan("p3"), alice);
    advance(60);
    expect(await store.sweep(1_000 + 110)).toBe(1);
    expect(await has(store, "p3")).toBe(true);
  });
});
