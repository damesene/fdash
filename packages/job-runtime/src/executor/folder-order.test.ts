import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { FakeClock, InMemoryRootRegistry, InMemoryVfs, testPath as p } from "@fdash-app/application/testing";
import type { Operation } from "@fdash-app/domain";
import { afterEach, describe, expect, it } from "vitest";
import { runPlan } from "../test-support/execute-plan.ts";
import { KillableJob, killsOf, treeOf } from "../test-support/killed-plan.ts";
import { type LocalRoots, localRoots } from "../test-support/local-plan.ts";

/**
 * Files wait in a group (`StepWindow`) while a later operation takes a folder on their way: they go
 * first, under whatever path the folder is named. Plans across devices, where a moved file still has
 * to leave its source after the copy; `killed-plan` has more of them, killed at every change.
 */
const move = (from: string, to: string): Operation => ({ type: "move", from: p(from), to: p(to) });
const copy = (from: string, to: string): Operation => ({ type: "copy", from: p(from), to: p(to) });
const rename = (path: string, newName: string): Operation => ({
  type: "rename",
  path: p(path),
  newName: newName as never,
});

describe("a folder that goes after files in it", () => {
  function setup(identities?: "none") {
    const clock = new FakeClock(100_000);
    const options = identities === undefined ? { clock } : { clock, identities };
    const media = new InMemoryVfs({ ...options, rootId: "media" as never }).seedFile("/in/a.txt", "a", 500);
    const backup = new InMemoryVfs({ ...options, rootId: "backup" as never })
      .seedDir("/out")
      .seedDir("/deep");
    const all = [media, backup];
    return { clock, all, media, backup, roots: new InMemoryRootRegistry(all) };
  }

  it.each([
    ["the target's folder is renamed", rename("/backup/out", "done"), "/backup/done/a.txt", "/media/in"],
    [
      "the target's folder is moved",
      move("/backup/out", "/backup/deep/x"),
      "/backup/deep/x/a.txt",
      "/media/in",
    ],
    ["the source's folder is renamed", rename("/media/in", "old"), "/backup/out/a.txt", "/media/old"],
    ["the source's folder is moved", move("/media/in", "/media/old"), "/backup/out/a.txt", "/media/old"],
  ])("is moved whole when %s", async (_, last, file, source) => {
    const env = setup();
    const run = await runPlan(env, [move("/media/in/a.txt", "/backup/out/a.txt"), last]);
    expect(run.outcome).toEqual({ status: "succeeded", result: {} });
    const tree = await treeOf(env.all);
    expect(tree[file]).toBe("file a");
    expect(tree[source]).toBe("directory");
    expect(Object.values(tree).filter((item) => item === "file a")).toHaveLength(1);
  });

  it("goes after files put into it through another root", async () => {
    const clock = new FakeClock(100_000);
    const disk = new InMemoryVfs({ rootId: "disk" as never, clock }).seedDir("/shows/new");
    const shows = new InMemoryVfs({
      rootId: "shows" as never,
      clock,
      mountOf: { vfs: disk, path: "/shows" },
    });
    const media = new InMemoryVfs({ rootId: "media" as never, clock }).seedFile("/a.txt", "a", 500);
    const roots = new InMemoryRootRegistry([disk, shows, media]);
    const run = await runPlan({ clock, roots }, [
      move("/media/a.txt", "/shows/new/a.txt"),
      rename("/disk/shows/new", "seen"),
    ]);
    expect(run.outcome.status).toBe("succeeded");
    expect(shows.readText("/seen/a.txt")).toBe("a");
    expect(media.exists("/a.txt")).toBe(false);
  });

  // Without identities a renamed folder is known by its time, which the files put into it change.
  it.each([
    ["renamed", rename("/backup/out", "done")],
    ["moved", move("/backup/out", "/backup/deep/x")],
  ])("is found again where it was %s, by the time the files gave it", async (_, last) => {
    const operations = [copy("/media/in/a.txt", "/backup/out/a.txt"), last];
    const aging = () => {
      const env = setup("none");
      const write = env.backup.write.bind(env.backup);
      env.backup.write = (...args) => {
        env.clock.advance(60_000);
        return write(...args);
      };
      return env;
    };
    const plain = aging();
    const whole = new KillableJob(plain, operations);
    expect((await whole.run())?.status).toBe("succeeded");
    for (const kill of killsOf(whole.changes)) {
      const env = aging();
      const job = new KillableJob(env, operations);
      await job.run(kill);
      expect([kill, await job.run()]).toMatchObject([kill, { status: "succeeded" }]);
      expect([kill, await treeOf(env.all)]).toEqual([kill, await treeOf(plain.all)]);
    }
  });
});

describe("a link to a folder that goes after files behind it", () => {
  let local: LocalRoots | undefined;

  afterEach(() => {
    local?.remove();
    local = undefined;
  });

  /** `/backup/link` leads to `/backup/out`; a junction needs no rights on Windows. */
  function linked(): LocalRoots {
    local = localRoots("folder-order", { apart: true });
    for (const name of ["a.txt", "b.txt"]) writeFileSync(join(local.path, "media", name), name);
    const out = join(local.path, "backup", "out");
    mkdirSync(out);
    symlinkSync(out, join(local.path, "backup", "link"), "junction");
    return local;
  }

  it.each([
    ["renamed", rename("/backup/link", "other")],
    ["moved", move("/backup/link", "/backup/other")],
  ])("%s", async (_, last) => {
    const { roots, tree } = linked();
    const run = await runPlan({ roots, clock: new FakeClock() }, [
      move("/media/a.txt", "/backup/link/a.txt"),
      last,
      move("/media/b.txt", "/backup/other/b.txt"),
    ]);
    expect(run.outcome).toEqual({ status: "succeeded", result: {} });
    expect(tree()).toEqual({
      "/backup/other": "symlink",
      "/backup/out": "directory",
      "/backup/out/a.txt": "file a.txt",
      "/backup/out/b.txt": "file b.txt",
    });
  });

  // Windows replaces no junction by a rename.
  it.skipIf(process.platform === "win32")("replaced by a file", async () => {
    const { roots, tree } = linked();
    const run = await runPlan(
      { roots, clock: new FakeClock() },
      [move("/media/a.txt", "/backup/link/a.txt"), move("/media/b.txt", "/backup/link")],
      { policy: "overwrite" },
    );
    expect(run.outcome).toEqual({ status: "succeeded", result: {} });
    expect(tree()).toEqual({
      "/backup/link": "file b.txt",
      "/backup/out": "directory",
      "/backup/out/a.txt": "file a.txt",
    });
  });
});

it("still renames many files in groups", async () => {
  const clock = new FakeClock(100_000);
  const media = new InMemoryVfs({ rootId: "media" as never, clock }).seedDir("/sub");
  for (let index = 0; index < 100; index += 1) media.seedFile(`/f${index}`, "x", 500);
  const groups: number[] = [];
  const run = await runPlan(
    { clock, roots: new InMemoryRootRegistry([media]) },
    Array.from({ length: 100 }, (_, index) => rename(`/media/f${index}`, `g${index}`)),
    { onIntended: (steps) => void groups.push(steps.length) },
  );
  expect(run.outcome.status).toBe("succeeded");
  expect(groups).toEqual([64, 36]);
});
