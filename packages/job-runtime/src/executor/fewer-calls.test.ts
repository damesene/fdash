import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ASYNC_FS, type FsCalls } from "@fdash-app/adapters-node";
import { FakeClock, InMemoryRootRegistry, InMemoryVfs, testPath as p } from "@fdash-app/application/testing";
import type { Operation } from "@fdash-app/domain";
import { afterEach, describe, expect, it } from "vitest";
import { runPlan } from "../test-support/execute-plan.ts";
import { type LocalRoots, localRoots } from "../test-support/local-plan.ts";

/** What a job may ask of the disk for one small file, on real folders. */
// The calls are counted, not timed: on a busy machine a case took over the usual 5 s.
describe("filesystem calls of a job", { timeout: 30_000 }, () => {
  let local: LocalRoots | undefined;

  afterEach(() => {
    local?.remove();
    local = undefined;
  });

  /** Counts the calls on paths and the opened files; the calls on an open file are not counted. */
  function counting(): { readonly fs: FsCalls; count(): number } {
    let calls = 0;
    const fs = Object.fromEntries(
      Object.entries(ASYNC_FS).map(([name, call]: [string, (...args: never[]) => unknown]) => [
        name,
        (...args: never[]) => {
          calls += 1;
          return call(...args);
        },
      ]),
    ) as unknown as FsCalls;
    return { fs, count: () => calls };
  }

  /** Calls per file: the difference between a job on 40 files and one on 20. */
  async function callsPerFile(operation: Operation): Promise<number> {
    const counts: number[] = [];
    for (const files of [20, 40]) {
      const counter = counting();
      local = localRoots("fewer-calls", { fsFor: () => counter.fs });
      const folder = join(local.path, "media", "in");
      mkdirSync(folder);
      for (let index = 0; index < files; index += 1) writeFileSync(join(folder, `f${index}`), "content");
      const run = await runPlan({ roots: local.roots, clock: new FakeClock() }, [operation]);
      expect(run.outcome.status).toBe("succeeded");
      counts.push(counter.count());
      local.remove();
    }
    const [few = 0, many = 0] = counts;
    return (many - few) / 20;
  }

  it("copies a small file with at most 28 calls", async () => {
    expect(
      await callsPerFile({ type: "copy", from: p("/media/in"), to: p("/backup/out") }),
    ).toBeLessThanOrEqual(28);
  });

  it("deletes a small file with at most 8 calls", async () => {
    expect(await callsPerFile({ type: "delete", path: p("/media/in") })).toBeLessThanOrEqual(8);
  });

  it("replaces a temporary file that a killed attempt left under the same name", async () => {
    local = localRoots("fewer-calls");
    writeFileSync(join(local.path, "media", "a.txt"), "new");
    writeFileSync(join(local.path, "backup", ".fdash-partial-job-1-1"), "half of it");
    const run = await runPlan({ roots: local.roots, clock: new FakeClock() }, [
      { type: "copy", from: p("/media/a.txt"), to: p("/backup/a.txt") },
      { type: "writeFile", path: p("/backup/b.txt"), content: new TextEncoder().encode("b") },
    ]);
    expect(run.outcome).toMatchObject({ status: "succeeded" });
    expect(readdirSync(join(local.path, "backup")).sort()).toEqual(["a.txt", "b.txt"]);
    expect(readFileSync(join(local.path, "backup", "a.txt"), "utf8")).toBe("new");
  });

  it("deletes nothing behind a folder that became a link after it was listed", async () => {
    // The listing says what to delete, but a folder is looked at again before it is entered.
    const clock = new FakeClock();
    const media = new InMemoryVfs({
      rootId: "media" as never,
      clock,
      capabilities: { supportsSymlinks: true },
    })
      .seedFile("/in/sub/a.txt", "a")
      .seedFile("/keep/precious.txt", "keep");
    const list = media.list.bind(media);
    media.list = async (dir, options) => {
      const listing = await list(dir, options);
      if (dir.equals(p("/media/in")) && media.exists("/in/sub/a.txt")) {
        await media.remove(p("/media/in/sub"), { recursive: true });
        await media.symlink(p("/media/in/sub"), p("/media/keep"));
      }
      return listing;
    };
    const roots = new InMemoryRootRegistry([media]);
    await runPlan({ roots, clock }, [{ type: "delete", path: p("/media/in") }]);
    expect(media.exists("/keep/precious.txt")).toBe(true);
    expect(media.exists("/in")).toBe(false);
  });

  it("gives a copy the time of the file it read, and knows it again after a crash", async () => {
    const clock = new FakeClock(100_000);
    const media = new InMemoryVfs({ rootId: "media" as never, clock }).seedFile("/a.txt", "old", 10_000);
    const backup = new InMemoryVfs({ rootId: "backup" as never, clock }).seedFile("/a.txt", "there", 1_000);
    const env = { clock, roots: new InMemoryRootRegistry([media, backup]) };
    const operations: Operation[] = [{ type: "copy", from: p("/media/a.txt"), to: p("/backup/a.txt") }];
    let begun = 0;
    const cut = await runPlan(env, operations, {
      policy: "rename",
      onIntended: () => {
        begun += 1;
        // Written again after the job looked at it and before it read it.
        if (begun === 1) media.seedFile("/a.txt", "newer content", 50_000);
        return undefined;
      },
      onEnded: () => false,
    });
    expect(backup.readText("/a (2).txt")).toBe("newer content");
    const resumed = await runPlan(env, operations, { policy: "rename", recorded: cut.recorded });
    expect(resumed.outcome.status).toBe("succeeded");
    expect(backup.exists("/a (3).txt")).toBe(false);
  });

  it("keeps the source of a move that was written again before it was read", async () => {
    const clock = new FakeClock(100_000);
    const media = new InMemoryVfs({ rootId: "media" as never, clock }).seedFile("/a.txt", "old", 10_000);
    const backup = new InMemoryVfs({ rootId: "backup" as never, clock });
    const env = { clock, roots: new InMemoryRootRegistry([media, backup]) };
    let begun = 0;
    const run = await runPlan(env, [{ type: "move", from: p("/media/a.txt"), to: p("/backup/a.txt") }], {
      onIntended: () => {
        begun += 1;
        if (begun === 1) media.seedFile("/a.txt", "newer content", 50_000);
        return undefined;
      },
    });
    expect(run.outcome).toMatchObject({ status: "failed", error: { details: { reason: "sourceChanged" } } });
    expect(media.readText("/a.txt")).toBe("newer content");
  });
});
