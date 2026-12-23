import { FakeClock, InMemoryRootRegistry, InMemoryVfs, testPath as p } from "@fdash-app/application/testing";
import { type ConflictPolicy, ok } from "@fdash-app/domain";
import { describe, expect, it } from "vitest";
import { failureOf, runPlan } from "../test-support/execute-plan.ts";

/**
 * Two roots that show the same folder: `/media` is `/disk/media` mounted once more, so one file has
 * two paths and no rename leads from one to the other (a container with separate bind mounts).
 */
function setup() {
  const clock = new FakeClock(1_000);
  const disk = new InMemoryVfs({ rootId: "disk" as never, clock, capabilities: { supportsSymlinks: true } })
    .seedFile("/media/a.txt", "content", 500)
    .seedFile("/media/show/s1/e1.mkv", "episode", 500);
  const media = new InMemoryVfs({
    rootId: "media" as never,
    clock,
    capabilities: { supportsSymlinks: true },
    mountOf: { vfs: disk, path: "/media" },
  });
  return { clock, disk, media, roots: new InMemoryRootRegistry([disk, media]) };
}

const POLICIES: ConflictPolicy[] = ["overwrite", "skip", "rename", "overwriteIfNewer", "ask"];

describe("roots that show the same files (F1)", () => {
  for (const policy of POLICIES) {
    for (const type of ["move", "copy"] as const) {
      it(`refuses to ${type} a file onto itself with policy ${policy} and keeps it`, async () => {
        const env = setup();
        const run = await runPlan(env, [{ type, from: p("/disk/media/a.txt"), to: p("/media/a.txt") }], {
          policy,
        });
        expect(failureOf(run)).toBe("CYCLE");
        expect(run.questions).toEqual([]);
        expect(env.disk.readText("/media/a.txt")).toBe("content");
      });

      it(`refuses to ${type} a folder onto itself with policy ${policy} and keeps its files`, async () => {
        const env = setup();
        const run = await runPlan(env, [{ type, from: p("/media/show"), to: p("/disk/media/show") }], {
          policy,
        });
        expect(failureOf(run)).toBe("CYCLE");
        expect(env.disk.readText("/media/show/s1/e1.mkv")).toBe("episode");
      });
    }
  }

  it("still moves a file to another folder through the other root", async () => {
    const env = setup();
    const run = await runPlan(env, [
      { type: "move", from: p("/disk/media/a.txt"), to: p("/media/show/a.txt") },
    ]);
    expect(run.outcome.status).toBe("succeeded");
    expect(env.disk.readText("/media/show/a.txt")).toBe("content");
    expect(env.disk.readText("/media/a.txt")).toBeUndefined();
  });

  it("keeps the source when the copy turns out to be the source itself", async () => {
    const env = setup();
    // The registry cannot tell before (a filesystem that answers late); the last check still holds.
    env.roots.sameEntry = async () => ok(false);
    const run = await runPlan(env, [{ type: "move", from: p("/disk/media/a.txt"), to: p("/media/a.txt") }], {
      policy: "overwrite",
    });
    expect(run.outcome.status).toBe("failed");
    expect(env.disk.readText("/media/a.txt")).toBe("content");
  });
});

describe("a folder into itself (F4)", () => {
  for (const type of ["copy", "move"] as const) {
    it(`refuses to ${type} it through an overlapping root before the target exists`, async () => {
      const env = setup();
      const run = await runPlan(env, [{ type, from: p("/disk/media/show"), to: p("/media/show/s1/show") }]);
      expect(failureOf(run)).toBe("CYCLE");
      expect(run.intended).toEqual([]);
      expect((await env.media.stat(p("/media/show/s1/show"))).ok).toBe(false);
    });

    it(`refuses to ${type} it when the target root is a folder inside it`, async () => {
      const env = setup();
      // The parents of the root `/media` are not visible, only the walk of `/disk/media` meets it.
      const run = await runPlan(env, [{ type, from: p("/disk/media"), to: p("/media/copy") }]);
      expect(failureOf(run)).toBe("CYCLE");
      expect(run.steps.filter((step) => step.status === "done")).toEqual([]);
      expect((await env.media.stat(p("/media/copy"))).ok).toBe(false);
      expect(env.disk.readText("/media/a.txt")).toBe("content");
    });
  }
});
