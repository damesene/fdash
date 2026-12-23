import { FakeClock, InMemoryRootRegistry, InMemoryVfs, testPath as p } from "@fdash-app/application/testing";
import { type ConflictPolicy, isPartialFileFor, type JobId, type Operation } from "@fdash-app/domain";
import { describe, expect, it } from "vitest";
import { failureOf, runPlan } from "../test-support/execute-plan.ts";
import { treeOf } from "../test-support/killed-plan.ts";

/**
 * Two roots that show one folder with other file numbers, or none: an overlay or pooled mount
 * (mergerfs, an Unraid user share) and its member folder, or one share mounted twice. Nothing `stat`
 * says tells that both paths lead to one item.
 */
function setup(identities: "own" | "none", caseSensitive = true) {
  const clock = new FakeClock(1_000);
  const capabilities = { supportsSymlinks: true, caseSensitive };
  const none = identities === "none" ? { identities } : {};
  const disk = new InMemoryVfs({ rootId: "disk" as never, clock, capabilities, ...none })
    .seedFile("/a.txt", "content", 500)
    .seedFile("/b.txt", "other", 500)
    .seedFile("/show/s1/e1.mkv", "episode", 500)
    .seedDir("/show/s2");
  const pool = new InMemoryVfs({
    rootId: "pool" as never,
    clock,
    deviceId: "pool",
    capabilities,
    mountOf: { vfs: disk, path: "/" },
    identities,
  });
  return { clock, disk, pool, roots: new InMemoryRootRegistry([disk, pool]) };
}

const POLICIES: ConflictPolicy[] = ["overwrite", "rename", "overwriteIfNewer"];

for (const identities of ["own", "none"] as const) {
  describe(`one folder in two views with ${identities === "own" ? "different" : "no"} identities`, () => {
    for (const type of ["move", "copy"] as const) {
      for (const [from, to] of [
        ["disk", "pool"],
        ["pool", "disk"],
      ] as const) {
        it(`does not ${type} a file onto itself from ${from} to ${to}`, async () => {
          for (const policy of POLICIES) {
            const env = setup(identities);
            const before = await treeOf([env.disk]);
            const run = await runPlan(env, [{ type, from: p(`/${from}/a.txt`), to: p(`/${to}/a.txt`) }], {
              policy,
            });
            // "Newer only" skips it: that loses nothing either.
            expect(failureOf(run)).toBe(policy === "overwriteIfNewer" ? undefined : "CYCLE");
            expect(await treeOf([env.disk])).toEqual(before);
          }
        });

        it(`does not ${type} a folder onto itself or into itself from ${from} to ${to}`, async () => {
          for (const target of ["/show", "/show/s1/show", "/show/s2/new"]) {
            const env = setup(identities);
            const before = await treeOf([env.disk]);
            const run = await runPlan(env, [{ type, from: p(`/${from}/show`), to: p(`/${to}${target}`) }], {
              policy: "overwrite",
            });
            expect([target, failureOf(run)]).toEqual([target, "CYCLE"]);
            expect(run.intended).toEqual([]);
            expect(await treeOf([env.disk])).toEqual(before);
          }
        });
      }

      it(`stops a ${type} into itself whose target folder an earlier step made`, async () => {
        const env = setup(identities);
        const run = await runPlan(env, [
          { type: "mkdir", path: p("/pool/show/new") },
          { type, from: p("/disk/show"), to: p("/pool/show/new/show") },
        ]);
        expect(failureOf(run)).toBe("CYCLE");
        expect(env.disk.readText("/show/s1/e1.mkv")).toBe("episode");
        expect(env.disk.exists("/show/new/show")).toBe(false);
      });
    }

    it("keeps a file moved to another case of its name", async () => {
      const env = setup(identities, false);
      const run = await runPlan(env, [{ type: "move", from: p("/disk/a.txt"), to: p("/pool/A.txt") }], {
        policy: "overwrite",
      });
      expect(failureOf(run)).toBe("CYCLE");
      expect(env.disk.readText("/a.txt")).toBe("content");
    });

    it("still moves files to other names and folders of the same view", async () => {
      const env = setup(identities);
      const run = await runPlan(
        env,
        [
          { type: "move", from: p("/disk/a.txt"), to: p("/pool/b.txt") },
          { type: "copy", from: p("/disk/b.txt"), to: p("/pool/B.txt") },
          { type: "move", from: p("/disk/show/s1"), to: p("/pool/show/s2/s1") },
        ],
        { policy: "overwrite" },
      );
      expect(run.outcome.status).toBe("succeeded");
      expect(await treeOf([env.disk])).toEqual({
        "/disk/b.txt": "file content",
        "/disk/B.txt": "file content",
        "/disk/show": "directory",
        "/disk/show/s2": "directory",
        "/disk/show/s2/s1": "directory",
        "/disk/show/s2/s1/e1.mkv": "file episode",
      });
    });

    it("keeps the source of a resumed move that finds it at the target", async () => {
      const env = setup(identities);
      const first = await runPlan(
        env,
        [{ type: "move", from: p("/disk/a.txt"), to: p("/pool/show/a.txt") }],
        {
          onIntended: () => false,
        },
      );
      // The recorded step names the source itself through the other view.
      const recorded = first.recorded.map((step) =>
        step.status === "started" ? { ...step, target: p("/pool/a.txt") } : step,
      );
      const run = await runPlan(env, [{ type: "move", from: p("/disk/a.txt"), to: p("/pool/a.txt") }], {
        recorded,
        policy: "overwrite",
      });
      expect(failureOf(run)).toBe("CYCLE");
      expect(env.disk.readText("/a.txt")).toBe("content");
    });
  });
}

describe("a pooled mount of two disks", () => {
  it("does not take a file from the pool to the member that holds it under the same name", async () => {
    // The pool shows both disks: what is written to the member appears beside the source.
    const env = setup("own");
    const stat = env.pool.stat.bind(env.pool);
    env.disk.seedFile("/late.txt", "late", 500);
    const diskStat = env.disk.stat.bind(env.disk);
    env.disk.stat = async (path) =>
      path.name === "late.txt" ? diskStat(p("/disk/missing")) : diskStat(path);
    env.pool.stat = stat;
    const run = await runPlan(env, [{ type: "move", from: p("/pool/late.txt"), to: p("/disk/late.txt") }]);
    expect(failureOf(run)).toBe("CYCLE");
    expect(env.disk.readText("/late.txt")).toBe("late");
  });
});

describe("the check for two views of one folder", () => {
  it("leaves no marker in the target while the job waits for the user, and still checks after", async () => {
    const env = setup("own");
    env.disk.seedFile("/a%3Ab/x.txt", "x", 500);
    const windows = new InMemoryVfs({
      rootId: "windows" as never,
      clock: env.clock,
      capabilities: { nameRules: { charset: "windows", requiresUtf8: true, maxLength: 255 } },
      mountOf: { vfs: env.disk, path: "/" },
      identities: "own",
    });
    env.disk.seedDir("/a%3Ab/sub");
    const roots = new InMemoryRootRegistry([env.disk, windows]);
    const seen: string[] = [];
    const operations: Operation[] = [
      { type: "copy", from: p("/disk/a%3Ab"), to: p("/windows/a%3Ab/sub/a%3Ab") },
    ];
    const run = await runPlan({ clock: env.clock, roots }, operations, {
      answers: [{ questionId: "q", resolution: "rename", applyToAll: false }],
      onAsked: async () => {
        seen.push(...Object.keys(await treeOf([env.disk])).filter((path) => path.includes(".fdash-")));
      },
    });
    expect(run.questions).toHaveLength(1);
    expect(seen).toEqual([]);
    expect(failureOf(run)).toBe("CYCLE");
    expect(Object.keys(await treeOf([env.disk])).filter((path) => path.includes(".fdash-"))).toEqual([]);
  });

  it("costs an ordinary copy one lookup per folder and leaves nothing behind", async () => {
    const clock = new FakeClock(1_000);
    const media = new InMemoryVfs({ rootId: "media" as never, clock });
    for (let index = 0; index < 100; index += 1) media.seedFile(`/in/f${index}`, "x", 500);
    const backup = new InMemoryVfs({ rootId: "backup" as never, clock });
    let lookups = 0;
    const stat = media.stat.bind(media);
    media.stat = async (path) => {
      if (isPartialFileFor(path, "job-1" as JobId)) lookups += 1;
      return stat(path);
    };
    const env = { clock, roots: new InMemoryRootRegistry([media, backup]) };
    const run = await runPlan(env, [{ type: "copy", from: p("/media/in"), to: p("/backup/in") }]);
    expect(run.outcome.status).toBe("succeeded");
    // Before anything is made, when the target folder exists, and with the first file.
    expect(lookups).toBeLessThanOrEqual(3);
    expect(Object.keys(await treeOf([backup]))).toHaveLength(101);
  });
});
