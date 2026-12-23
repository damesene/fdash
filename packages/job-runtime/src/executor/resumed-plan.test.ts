import { FakeClock, InMemoryRootRegistry, InMemoryVfs, testPath as p } from "@fdash-app/application/testing";
import type { Operation } from "@fdash-app/domain";
import { describe, expect, it } from "vitest";
import { failureOf, runPlan } from "../test-support/execute-plan.ts";

/** Jobs cut off at a chosen point and run again with what they had recorded (F2, F3). */
function setup(sameDevice = false) {
  const clock = new FakeClock(100_000);
  const media = new InMemoryVfs({ rootId: "media" as never, clock, capabilities: { supportsSymlinks: true } })
    .seedFile("/docs/a.txt", "aaaa", 10_000)
    .seedFile("/docs/b.txt", "bb", 20_000)
    .seedFile("/docs/sub/c.txt", "c", 30_000);
  const backup = new InMemoryVfs({
    rootId: "backup" as never,
    clock,
    deviceId: sameDevice ? "media" : "other",
    capabilities: { supportsSymlinks: true },
  });
  return { clock, media, backup, roots: new InMemoryRootRegistry([media, backup]) };
}

const DOCS = (type: "copy" | "move"): Operation => ({ type, from: p("/media/docs"), to: p("/backup/docs") });
const FILE = (type: "copy" | "move"): Operation => ({
  type,
  from: p("/media/docs/a.txt"),
  to: p("/backup/a.txt"),
});

describe("a resumed plan", () => {
  for (const sameDevice of [true, false]) {
    const where = sameDevice ? "on one device" : "across devices";

    it(`accepts a file it moved ${where} without having reported it`, async () => {
      const env = setup(sameDevice);
      const first = await runPlan(env, [FILE("move")], { onEnded: () => false });
      expect(env.media.readText("/docs/a.txt")).toBeUndefined();
      const second = await runPlan(env, [FILE("move")], { recorded: first.recorded });
      expect(second.outcome.status).toBe("succeeded");
      expect(second.steps.map((step) => [step.ref, step.status])).toEqual([["0:", "done"]]);
      expect(env.backup.readText("/a.txt")).toBe("aaaa");
    });

    it(`accepts a folder it moved ${where} without having reported it`, async () => {
      const env = setup(sameDevice);
      const first = await runPlan(env, [DOCS("move")], {
        onEnded: (step) => (step.ref === "0:" ? false : undefined),
      });
      expect((await env.media.stat(p("/media/docs"))).ok).toBe(false);
      const second = await runPlan(env, [DOCS("move")], { recorded: first.recorded });
      expect(second.outcome.status).toBe("succeeded");
      expect(env.backup.readText("/docs/sub/c.txt")).toBe("c");
    });

    it(`does not take a file lost ${where} for a moved one`, async () => {
      const env = setup(sameDevice);
      const first = await runPlan(env, [FILE("move")], { onIntended: () => false });
      await env.media.remove(p("/media/docs/a.txt"), { recursive: false });
      env.backup.seedFile("/a.txt", "another", 10_000);
      const second = await runPlan(env, [FILE("move")], { recorded: first.recorded });
      expect(failureOf(second)).toBe("NOT_FOUND");
    });

    it(`does not take a new file with the lost one's number for a moved one ${where}`, async () => {
      for (const content of ["another", "aaaa"]) {
        const env = setup(sameDevice);
        const lost = await env.media.stat(p("/media/docs/a.txt"));
        const first = await runPlan(env, [FILE("move")], { onIntended: () => false });
        await env.media.remove(p("/media/docs/a.txt"), { recursive: false });
        env.backup.seedFile("/a.txt", content, 50_000);
        env.backup.reuseIdentity("/a.txt", (lost.ok && lost.value.identity) || "");
        const second = await runPlan(env, [FILE("move")], { recorded: first.recorded });
        expect(failureOf(second)).toBe("NOT_FOUND");
      }
    });

    it(`does not take what was at the target before for the moved file ${where}`, async () => {
      const env = setup(sameDevice);
      // Same size and time as the source: it proves nothing.
      env.backup.seedFile("/a.txt", "AAAA", 10_000);
      const first = await runPlan(env, [FILE("move")], { policy: "overwrite", onIntended: () => false });
      await env.media.remove(p("/media/docs/a.txt"), { recursive: false });
      const second = await runPlan(env, [FILE("move")], { policy: "overwrite", recorded: first.recorded });
      expect(failureOf(second)).toBe("NOT_FOUND");
      expect(env.backup.readText("/a.txt")).toBe("AAAA");
    });
  }

  it("fails when a source is missing that no attempt recorded", async () => {
    const env = setup();
    env.backup.seedFile("/a.txt", "aaaa", 10_000);
    await env.media.remove(p("/media/docs/a.txt"), { recursive: false });
    expect(failureOf(await runPlan(env, [FILE("move")]))).toBe("NOT_FOUND");
  });

  it("removes the source of a file it had copied completely, without copying it again", async () => {
    const env = setup();
    env.backup.seedFile("/a.txt", "aaaa", 10_000);
    const before = await runPlan(setup(), [FILE("move")], { onIntended: () => false });
    const run = await runPlan(env, [FILE("move")], { recorded: before.recorded });
    expect(run.outcome.status).toBe("succeeded");
    expect(run.questions).toEqual([]);
    expect(env.media.readText("/docs/a.txt")).toBeUndefined();
  });

  it("copies again when the source changed since", async () => {
    const env = setup();
    env.backup.seedFile("/a.txt", "aaaa", 10_000);
    env.media.seedFile("/docs/a.txt", "newer", 90_000);
    const before = await runPlan(setup(), [FILE("move")], { onIntended: () => false });
    const run = await runPlan(env, [FILE("move")], { policy: "overwrite", recorded: before.recorded });
    expect(run.outcome.status).toBe("succeeded");
    expect(env.backup.readText("/a.txt")).toBe("newer");
  });

  it("leaves no second numbered copy with policy 'rename'", async () => {
    const env = setup();
    env.backup.seedFile("/docs/a.txt", "old", 1).seedFile("/docs/b.txt", "old", 1);
    const first = await runPlan(env, [DOCS("copy")], { policy: "rename", onEnded: () => false });
    expect(env.backup.readText("/docs/a (2).txt")).toBe("aaaa");
    const second = await runPlan(env, [DOCS("copy")], { policy: "rename", recorded: first.recorded });
    expect(second.outcome.status).toBe("succeeded");
    const listed = await env.backup.list(p("/backup/docs"));
    expect(listed.ok ? listed.value.entries.map((entry) => entry.name).sort() : []).toEqual([
      "a (2).txt",
      "a.txt",
      "b (2).txt",
      "b.txt",
      "sub",
    ]);
  });

  it("does not ask again about a step it finished", async () => {
    const env = setup();
    env.backup.seedFile("/a.txt", "old", 1);
    const answers = [{ questionId: "q", resolution: "overwrite" as const, applyToAll: false }];
    const first = await runPlan(env, [FILE("copy")], { answers, onEnded: () => false });
    expect(first.questions).toHaveLength(1);
    const second = await runPlan(env, [FILE("copy")], { recorded: first.recorded });
    expect(second.questions).toEqual([]);
    expect(second.outcome.status).toBe("succeeded");
  });

  it("keeps a moved folder whose item was skipped before, and counts it again (F3)", async () => {
    for (const sameDevice of [true, false]) {
      const env = setup(sameDevice);
      env.backup.seedFile("/docs/a.txt", "old", 1);
      const first = await runPlan(env, [DOCS("move")], {
        policy: "skip",
        onEnded: (step) => (step.ref === "0:b.txt" ? false : undefined),
      });
      expect(first.outcome.status).toBe("cancelled");
      const second = await runPlan(env, [DOCS("move")], { policy: "skip", recorded: first.recorded });
      expect(second.outcome).toMatchObject({ status: "succeeded", result: { itemsSkipped: 1 } });
      expect(env.media.readText("/docs/a.txt")).toBe("aaaa");
      expect(env.media.readText("/docs/b.txt")).toBeUndefined();
      expect(env.backup.readText("/docs/a.txt")).toBe("old");
      expect(env.backup.readText("/docs/sub/c.txt")).toBe("c");
    }
  });

  it("does not repeat a rename or a written file it had done", async () => {
    const env = setup();
    const operations: Operation[] = [
      { type: "rename", path: p("/media/docs/a.txt"), newName: "z.txt" as never },
      { type: "writeFile", path: p("/media/new.txt"), content: new TextEncoder().encode("new") },
    ];
    for (const last of ["0:", "1:"]) {
      const cut = setup();
      const first = await runPlan(cut, operations, {
        policy: "rename",
        onEnded: (step) => (step.ref === last ? false : undefined),
      });
      cut.clock.advance(60_000);
      const second = await runPlan(cut, operations, { policy: "rename", recorded: first.recorded });
      expect(second.outcome.status).toBe("succeeded");
      expect(cut.media.readText("/docs/z.txt")).toBe("aaaa");
      expect(cut.media.readText("/new.txt")).toBe("new");
      expect(cut.media.readText("/new (2).txt")).toBeUndefined();
    }
    expect(env.media.readText("/docs/a.txt")).toBe("aaaa");
  });
});
