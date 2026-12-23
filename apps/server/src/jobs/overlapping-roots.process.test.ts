import {
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { basename, join } from "node:path";
import { testPath as p } from "@fdash-app/application/testing";
import {
  type ConflictPolicy,
  createPlan,
  createPlanJob,
  type JobId,
  type Operation,
  OWNER_IDENTITY,
  type PlanId,
  unwrap,
} from "@fdash-app/domain";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createIsolationCore, type IsolationCore, untilStatus } from "../test-support/isolation-core.ts";
import { createTempDir, type TempDir } from "../test-support/temp-dir.ts";

/**
 * Jobs of the real worker on two roots that show the same files. With `FDASH_TEST_MOUNTED_ROOTS`
 * (`<folder>:<folder>`, one folder mounted twice, docs/testing.md) they also run over separate
 * mounts, where no rename leads across and a move copies.
 */
// biome-ignore lint/style/noProcessEnv: test-only, mounts need root and are made outside the test.
const MOUNTED = process.env.FDASH_TEST_MOUNTED_ROOTS?.split(":");

interface Overlap {
  readonly name: string;
  /** The folder of the test under both paths. */
  make(dir: string): { readonly all: string; readonly media: string; remove(): void };
}

const OVERLAPS: Overlap[] = [
  {
    name: "a root inside another root",
    make: (dir) => {
      mkdirSync(join(dir, "all", "media"), { recursive: true });
      return { all: join(dir, "all"), media: join(dir, "all", "media"), remove: () => undefined };
    },
  },
];
const [first, second] = MOUNTED ?? [];
if (first !== undefined && second !== undefined) {
  OVERLAPS.push({
    name: "two mounts of one folder",
    make: () => {
      const all = mkdtempSync(join(first, "overlap-"));
      mkdirSync(join(all, "media"));
      return {
        all,
        media: join(second, basename(all), "media"),
        remove: () => rmSync(all, { recursive: true, force: true }),
      };
    },
  });
}

describe.each(OVERLAPS)("jobs on $name", ({ make }) => {
  let dir: TempDir;
  let roots: ReturnType<typeof make>;
  let isolated: IsolationCore;
  let count = 0;

  beforeEach(async () => {
    dir = createTempDir("overlapping-roots");
    roots = make(dir.path);
    mkdirSync(join(roots.media, "show", "s1"), { recursive: true });
    writeFileSync(join(roots.media, "a.txt"), "content");
    writeFileSync(join(roots.media, "show", "s1", "e1.mkv"), "episode");
    isolated = await createIsolationCore(dir.path, {
      extraRoots: ["all"],
      rootPaths: { all: roots.all, media: roots.media },
    });
  });

  afterEach(async () => {
    await isolated.close();
    roots.remove();
    dir.remove();
  });

  async function run(operations: Operation[], conflictPolicy: ConflictPolicy = "overwrite") {
    count += 1;
    const plan = createPlan({
      id: `plan-overlap-${count}` as PlanId,
      title: "Overlap",
      origin: { kind: "core" },
      operations,
      conflictPolicy,
    });
    const id = `job-overlap-${count}` as JobId;
    const job = createPlanJob({ id, ownerId: OWNER_IDENTITY.id, plan, now: Date.now() });
    unwrap(await isolated.core.coordinator.submit(job));
    return (await untilStatus(isolated.core, id, ["succeeded", "failed", "waitingInput"])).job;
  }

  const read = (...names: string[]) => readFileSync(join(roots.media, ...names), "utf8");

  it("refuses to move or copy files and folders onto themselves, and loses none", async () => {
    for (const type of ["move", "copy"] as const) {
      for (const policy of ["overwrite", "rename", "ask"] as const) {
        const file = await run([{ type, from: p("/all/media/a.txt"), to: p("/media/a.txt") }], policy);
        expect([type, policy, file.status, file.error?.code]).toEqual([type, policy, "failed", "CYCLE"]);
        const folder = await run([{ type, from: p("/media/show"), to: p("/all/media/show") }], policy);
        expect([type, policy, folder.status, folder.error?.code]).toEqual([type, policy, "failed", "CYCLE"]);
      }
    }
    expect(readdirSync(roots.media).sort()).toEqual(["a.txt", "show"]);
    expect(read("a.txt")).toBe("content");
    expect(read("show", "s1", "e1.mkv")).toBe("episode");
  }, 60_000);

  it("refuses a folder into itself through the other root or a link, before anything is made", async () => {
    // A junction needs no rights on Windows; elsewhere the type is ignored.
    symlinkSync(join(roots.media, "show", "s1"), join(roots.media, "link"), "junction");
    for (const type of ["move", "copy"] as const) {
      const targets: [string, string][] = [
        ["/all/media/show", "/media/show/s1/show"],
        ["/media/show", "/media/link/show"],
        ["/all/media", "/media/copy"],
      ];
      for (const [from, to] of targets) {
        const ended = await run([{ type, from: p(from), to: p(to) }]);
        expect([type, from, ended.status, ended.error?.code]).toEqual([type, from, "failed", "CYCLE"]);
      }
    }
    expect(readdirSync(join(roots.media, "show", "s1"))).toEqual(["e1.mkv"]);
    expect(readdirSync(roots.media).sort()).toEqual(["a.txt", "link", "show"]);
  }, 60_000);

  it("still moves files and folders to other places through the other root", async () => {
    const ended = await run([
      { type: "move", from: p("/all/media/a.txt"), to: p("/media/show/a.txt") },
      { type: "move", from: p("/media/show"), to: p("/all/moved") },
    ]);
    expect(ended.error).toBeUndefined();
    expect(readdirSync(roots.media)).toEqual([]);
    expect(readFileSync(join(roots.all, "moved", "a.txt"), "utf8")).toBe("content");
    expect(readFileSync(join(roots.all, "moved", "s1", "e1.mkv"), "utf8")).toBe("episode");
  }, 60_000);

  it("moves a hard link onto another one of the same file without losing it", async () => {
    linkSync(join(roots.media, "a.txt"), join(roots.media, "show", "a.txt"));
    const ended = await run([{ type: "move", from: p("/all/media/a.txt"), to: p("/media/show/a.txt") }]);
    expect(ended.error).toBeUndefined();
    expect(existsSync(join(roots.media, "a.txt"))).toBe(false);
    expect(read("show", "a.txt")).toBe("content");
  }, 60_000);
});
