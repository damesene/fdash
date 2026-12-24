import { mkdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { synchronousFsFor } from "@fdash-app/adapters-node";
import { FakeClock, InMemoryRootRegistry, InMemoryVfs, testPath as p } from "@fdash-app/application/testing";
import { type ConflictPolicy, domainError, err, type Operation, unwrap } from "@fdash-app/domain";
import { describe, expect, it } from "vitest";
import { failureOf, runPlan } from "../test-support/execute-plan.ts";
import { type Kill, type KillableEnv, KillableJob, treeOf } from "../test-support/killed-plan.ts";
import { localRoots } from "../test-support/local-plan.ts";

/**
 * A worker was killed during a step, and before the job goes on the user puts a file of their own at
 * the step's target, with the size and the time of the source: it must never pass for the copy.
 */
const TIME = 1_700_000_000_000;

interface Env extends KillableEnv {
  put(root: "media" | "backup", name: string, content: string, mtimeMs: number): void;
  remove(): void;
}

function inMemory(sameDevice = false) {
  const clock = new FakeClock(TIME + 100_000);
  const capabilities = { supportsSymlinks: true };
  const media = new InMemoryVfs({ rootId: "media" as never, clock, capabilities });
  const deviceId = sameDevice ? "media" : "other";
  const backup = new InMemoryVfs({ rootId: "backup" as never, clock, deviceId, capabilities });
  const all = [media, backup];
  return {
    clock,
    media,
    backup,
    all,
    roots: new InMemoryRootRegistry(all),
    put: (root: "media" | "backup", name: string, content: string, mtimeMs: number) => {
      (root === "media" ? media : backup).seedFile(`/${name}`, content, mtimeMs);
    },
    remove: () => undefined,
  };
}

function onDisk(fsFor: typeof synchronousFsFor | undefined): Env {
  const local = localRoots("replaced-copy", {
    apart: true,
    ...(fsFor === undefined ? {} : { fsFor: fsFor(() => undefined) }),
  });
  return {
    clock: { now: () => Date.now() },
    all: local.roots.list().map((root) => unwrap(local.roots.provider(root.path.rootId))),
    roots: local.roots,
    put: (root, name, content, mtimeMs) => {
      const file = join(local.path, root, name);
      mkdirSync(join(file, ".."), { recursive: true });
      // A new file, as a program that saves by replacing makes it.
      rmSync(file, { force: true });
      writeFileSync(file, content);
      utimesSync(file, mtimeMs / 1000, mtimeMs / 1000);
    },
    remove: () => local.remove(),
  };
}

const PLACES: readonly (readonly [string, () => Env])[] = [
  ["in memory", () => inMemory()],
  ["on disk, asynchronous", () => onDisk(undefined)],
  ["on disk, synchronous", () => onDisk(synchronousFsFor)],
];
const KILLS: readonly (readonly [string, Kill])[] = [
  ["before the copy was in place", { at: 1, when: "after" }],
  ["after the copy was in place", { at: 2, when: "after" }],
];
const MOVE: Operation = { type: "move", from: p("/media/a.txt"), to: p("/backup/a.txt") };
const BOTH = { "/media/a.txt": "file ORIGINAL", "/backup/a.txt": "file USERFILE" };

/** What the job leaves: a retry skips where the job itself would give a new name. */
const LEFT = {
  skip: { resume: BOTH, retry: BOTH },
  rename: {
    resume: { "/backup/a.txt": "file USERFILE", "/backup/a (2).txt": "file ORIGINAL" },
    retry: BOTH,
  },
  overwrite: {
    resume: { "/backup/a.txt": "file ORIGINAL" },
    retry: { "/backup/a.txt": "file ORIGINAL" },
  },
} as const;

describe.each(PLACES)("a file of the user's at the target of a killed move, %s", (_place, setup) => {
  for (const [when, kill] of KILLS) {
    for (const how of ["resume", "retry"] as const) {
      for (const policy of ["skip", "rename", "overwrite"] as const satisfies ConflictPolicy[]) {
        it.each([0, 1_000])(
          `is met as an existing item by a ${how} with ${policy}, ${when} (+%i ms)`,
          async (later) => {
            const env = setup();
            env.put("media", "a.txt", "ORIGINAL", TIME);
            const job = new KillableJob(env, [MOVE], { policy });
            expect(await job.run(kill)).toBeUndefined();
            env.put("backup", "a.txt", "USERFILE", TIME + later);
            if (how === "retry") expect(await job.retry()).toBe("started");
            const outcome = await job.run();
            expect(outcome?.status).toBe("succeeded");
            const left = LEFT[policy][how];
            expect(await treeOf(env.all)).toEqual(left);
            expect(outcome?.result.itemsSkipped ?? 0).toBe(left === BOTH ? 1 : 0);
            env.remove();
          },
        );
      }
    }
  }

  it.each(["resume", "retry"] as const)("ends the move in a %s when it holds the same", async (how) => {
    const env = setup();
    env.put("media", "a.txt", "ORIGINAL", TIME);
    const job = new KillableJob(env, [MOVE], { policy: "skip" });
    await job.run({ at: 1, when: "after" });
    env.put("backup", "a.txt", "ORIGINAL", TIME);
    if (how === "retry") expect(await job.retry()).toBe("started");
    expect((await job.run())?.result.itemsSkipped ?? 0).toBe(0);
    expect(await treeOf(env.all)).toEqual({ "/backup/a.txt": "file ORIGINAL" });
    env.remove();
  });
});

describe("other steps cut off before they began", () => {
  const FROM = p("/media/a.txt");
  const TO = p("/backup/a.txt");

  async function resumed(env: ReturnType<typeof inMemory>, operations: Operation[], put: () => unknown) {
    const first = await runPlan(env, operations, { policy: "skip", onIntended: () => false });
    await put();
    return runPlan(env, operations, { policy: "skip", recorded: first.recorded });
  }

  it("keeps the source of a move on one device", async () => {
    const env = inMemory(true);
    env.put("media", "a.txt", "ORIGINAL", TIME);
    await resumed(env, [MOVE], () => env.put("backup", "a.txt", "USERFILE", TIME));
    expect(await treeOf(env.all)).toEqual(BOTH);
  });

  it("does not take the user's file for a finished copy", async () => {
    const env = inMemory();
    env.put("media", "a.txt", "ORIGINAL", TIME);
    const run = await resumed(env, [{ type: "copy", from: FROM, to: TO }], () =>
      env.put("backup", "a.txt", "USERFILE", TIME),
    );
    expect(run.outcome).toMatchObject({ status: "succeeded", result: { itemsSkipped: 1 } });
  });

  it("does not take the user's file for a written one", async () => {
    const env = inMemory();
    const content = new TextEncoder().encode("ORIGINAL");
    const run = await resumed(env, [{ type: "writeFile", path: TO, content }], () =>
      env.put("backup", "a.txt", "USERFILE", env.clock.now()),
    );
    expect(run.steps.map((step) => step.status)).toEqual(["skipped"]);
    expect(await treeOf(env.all)).toEqual({ "/backup/a.txt": "file USERFILE" });
  });

  it.each([
    ["keeps a link when the one at the target leads elsewhere", "/backup/two", true],
    ["removes a link when the one at the target leads to the same", "/backup/one", false],
  ] as const)("%s", async (_, leadsTo, kept) => {
    const env = inMemory();
    env.put("backup", "one", "1", TIME);
    env.put("backup", "two", "2", TIME);
    env.put("media", "one", "1", TIME);
    unwrap(await env.media.symlink(FROM, p("/media/one")));
    const stat = env.media.stat.bind(env.media);
    // Only a root with several mounts has such a link; here it is one that leads to the other root.
    env.media.stat = async (path) => {
      const found = await stat(path);
      return found.ok && found.value.kind === "symlink"
        ? { ok: true, value: { ...found.value, symlink: { target: p("/backup/one") } } }
        : found;
    };
    await resumed(env, [MOVE], async () => unwrap(await env.backup.symlink(TO, p(leadsTo))));
    expect((await treeOf(env.all))["/media/a.txt"]).toBe(kept ? "symlink" : undefined);
  });

  it.each([
    ["another number", false],
    ["the number of the copy", true],
  ])("keeps the source when a file with %s replaced the copy after it was compared", async (_, reused) => {
    const env = inMemory();
    env.put("media", "a.txt", "ORIGINAL", TIME);
    const sync = env.backup.sync.bind(env.backup);
    env.backup.sync = async (paths) => {
      const copy = unwrap(await env.backup.stat(TO));
      unwrap(await env.backup.remove(TO, { recursive: false }));
      env.put("backup", "a.txt", "USERFILE", TIME);
      if (reused) env.backup.reuseIdentity("/a.txt", copy.identity ?? "");
      return sync(paths);
    };
    const run = await resumed(env, [MOVE], () => env.put("backup", "a.txt", "ORIGINAL", TIME));
    expect(failureOf(run)).toBe("IO_ERROR");
    expect(await treeOf(env.all)).toEqual(BOTH);
  });

  it("keeps the source that was replaced after it was compared", async () => {
    const env = inMemory();
    env.put("media", "a.txt", "ORIGINAL", TIME);
    const sync = env.backup.sync.bind(env.backup);
    env.backup.sync = async (paths) => {
      const source = unwrap(await env.media.stat(FROM));
      unwrap(await env.media.remove(FROM, { recursive: false }));
      env.put("media", "a.txt", "USERFILE", TIME);
      env.media.reuseIdentity("/a.txt", source.identity ?? "");
      return sync(paths);
    };
    const run = await resumed(env, [MOVE], () => env.put("backup", "a.txt", "ORIGINAL", TIME));
    expect(failureOf(run)).toBe("IO_ERROR");
    expect((await treeOf(env.all))["/media/a.txt"]).toBe("file USERFILE");
  });

  it.each([
    ["skip", { status: "succeeded", result: { itemsSkipped: 1 } }, "ORIGINAL"],
    ["overwrite", { status: "succeeded" }, undefined],
  ] as const)(
    "lets the policy %s decide about a target that cannot be read",
    async (policy, outcome, left) => {
      const env = inMemory();
      env.put("media", "a.txt", "ORIGINAL", TIME);
      const first = await runPlan(env, [MOVE], { policy, onIntended: () => false });
      env.put("backup", "a.txt", "ORIGINAL", TIME);
      const read = env.backup.read.bind(env.backup);
      env.backup.read = async (path, ...rest) =>
        path.equals(TO) ? err(domainError("PERMISSION_DENIED", "Mode 0")) : read(path, ...rest);
      const run = await runPlan(env, [MOVE], { policy, recorded: first.recorded });
      expect(run.outcome).toMatchObject(outcome);
      expect(env.media.readText("/a.txt")).toBe(left);
    },
  );

  it("fails and removes nothing when the source cannot be read", async () => {
    const env = inMemory();
    env.put("media", "a.txt", "ORIGINAL", TIME);
    env.media.read = async () => err(domainError("PERMISSION_DENIED", "Mode 0"));
    const run = await resumed(env, [MOVE], () => env.put("backup", "a.txt", "ORIGINAL", TIME));
    expect(failureOf(run)).toBe("PERMISSION_DENIED");
    expect((await env.media.stat(FROM)).ok).toBe(true);
  });
});
