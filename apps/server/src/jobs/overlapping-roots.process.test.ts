import {
  chmodSync,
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
 * mounts, where no rename leads across and a move copies; with `FDASH_TEST_OVERLAY_ROOTS`
 * (`<upper folder>:<overlay mount>`) over an overlay, which gives the same files other numbers.
 */
// biome-ignore lint/style/noProcessEnv: test-only, mounts need root and are made outside the test.
const { FDASH_TEST_MOUNTED_ROOTS, FDASH_TEST_OVERLAY_ROOTS } = process.env;

/** Windows has no folder modes, and root writes everywhere. */
const CANNOT_CLOSE_FOLDERS = process.platform === "win32" || process.getuid?.() === 0;

interface Overlap {
  readonly name: string;
  /** Whether the numbers of the files tell that both roots show the same ones. */
  readonly sameNumbers: boolean;
  /** The folder of the test under both paths. */
  make(dir: string): { readonly all: string; readonly media: string; remove(): void };
}

const OVERLAPS: Overlap[] = [
  {
    name: "a root inside another root",
    sameNumbers: true,
    make: (dir) => {
      mkdirSync(join(dir, "all", "media"), { recursive: true });
      return { all: join(dir, "all"), media: join(dir, "all", "media"), remove: () => undefined };
    },
  },
];
for (const [name, folders] of [
  ["two mounts of one folder", FDASH_TEST_MOUNTED_ROOTS],
  ["an overlay and its upper folder", FDASH_TEST_OVERLAY_ROOTS],
] as const) {
  const [first, second] = folders?.split(":") ?? [];
  if (first === undefined || second === undefined) continue;
  OVERLAPS.push({
    name,
    sameNumbers: folders === FDASH_TEST_MOUNTED_ROOTS,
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

describe.each(OVERLAPS)("jobs on $name", ({ make, sameNumbers }) => {
  let dir: TempDir;
  let roots: ReturnType<typeof make>;
  let isolated: IsolationCore;
  let count = 0;

  /** The folder itself: an overlay mount may still show a name that is gone below it. */
  const folder = () => join(roots.all, "media");

  beforeEach(async () => {
    dir = createTempDir("overlapping-roots");
    roots = make(dir.path);
    mkdirSync(join(folder(), "show", "s1"), { recursive: true });
    writeFileSync(join(folder(), "a.txt"), "content");
    writeFileSync(join(folder(), "show", "s1", "e1.mkv"), "episode");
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

  const read = (...names: string[]) => readFileSync(join(folder(), ...names), "utf8");

  it("refuses to move or copy files and folders onto themselves, and loses none", async () => {
    for (const type of ["move", "copy"] as const) {
      // Without equal numbers the job finds out only when it writes, after a question.
      for (const policy of sameNumbers
        ? (["overwrite", "rename", "ask"] as const)
        : (["overwrite", "rename"] as const)) {
        const file = await run([{ type, from: p("/all/media/a.txt"), to: p("/media/a.txt") }], policy);
        expect([type, policy, file.status, file.error?.code]).toEqual([type, policy, "failed", "CYCLE"]);
        const folder = await run([{ type, from: p("/media/show"), to: p("/all/media/show") }], policy);
        expect([type, policy, folder.status, folder.error?.code]).toEqual([type, policy, "failed", "CYCLE"]);
      }
    }
    expect(readdirSync(folder()).sort()).toEqual(["a.txt", "show"]);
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
    expect(readdirSync(join(folder(), "show", "s1"))).toEqual(["e1.mkv"]);
    expect(readdirSync(folder()).sort()).toEqual(["a.txt", "link", "show"]);
  }, 60_000);

  it("still moves files and folders to other places through the other root", async () => {
    const ended = await run([
      { type: "move", from: p("/all/media/a.txt"), to: p("/media/show/a.txt") },
      { type: "move", from: p("/media/show"), to: p("/all/moved") },
    ]);
    expect(ended.error).toBeUndefined();
    expect(readdirSync(folder())).toEqual([]);
    expect(readFileSync(join(roots.all, "moved", "a.txt"), "utf8")).toBe("content");
    expect(readFileSync(join(roots.all, "moved", "s1", "e1.mkv"), "utf8")).toBe("episode");
  }, 60_000);

  describe.skipIf(CANNOT_CLOSE_FOLDERS)("with a target folder that cannot be written", () => {
    it("merges what goes into the folders below it", async () => {
      for (const type of ["copy", "move"] as const) {
        const target = join(folder(), type);
        mkdirSync(join(target, "s1"), { recursive: true });
        chmodSync(target, 0o555);
        try {
          const ended = await run([{ type, from: p("/all/media/show"), to: p(`/media/${type}`) }]);
          expect([type, ended.status, ended.error?.code]).toEqual([type, "succeeded", undefined]);
          expect(readdirSync(target)).toEqual(["s1"]);
          expect(readdirSync(join(target, "s1"))).toEqual(["e1.mkv"]);
          expect(existsSync(join(folder(), "show"))).toBe(type === "copy");
        } finally {
          chmodSync(target, 0o755);
        }
      }
    }, 60_000);

    it("still refuses a folder into itself before anything is made", async () => {
      const target = join(folder(), "show", "into");
      mkdirSync(join(target, "s1"), { recursive: true });
      chmodSync(target, 0o555);
      try {
        for (const type of ["copy", "move"] as const) {
          const ended = await run([{ type, from: p("/all/media/show"), to: p("/media/show/into") }]);
          expect([type, ended.status, ended.error?.code]).toEqual([type, "failed", "CYCLE"]);
        }
        expect(readdirSync(join(target, "s1"))).toEqual([]);
        expect(read("show", "s1", "e1.mkv")).toBe("episode");
      } finally {
        chmodSync(target, 0o755);
      }
    }, 60_000);
  });

  it("moves a hard link onto another one of the same file without losing it", async () => {
    linkSync(join(folder(), "a.txt"), join(folder(), "show", "a.txt"));
    const ended = await run([{ type: "move", from: p("/all/media/a.txt"), to: p("/media/show/a.txt") }]);
    expect(ended.error).toBeUndefined();
    expect(existsSync(join(folder(), "a.txt"))).toBe(false);
    expect(read("show", "a.txt")).toBe("content");
  }, 60_000);
});
