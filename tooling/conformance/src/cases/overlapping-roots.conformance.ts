import { existsSync } from "node:fs";
import { chmod, link, mkdir, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import type { ConflictPolicyDto, JobDto } from "@fdash-app/contracts";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { type TestRoot, useTestedCore } from "../harness/core.ts";
import { at, submitOperations, type TestOperation } from "../harness/operations.ts";
import { stopped, succeeded } from "../harness/requests.ts";

/** Windows has no folder modes, and root writes everywhere. */
const CANNOT_CLOSE_FOLDERS = process.platform === "win32" || process.getuid?.() === 0;

interface Overlap {
  readonly name: string;
  /** Whether the numbers of the files tell that both roots show the same ones. */
  readonly sameNumbers: boolean;
  /** The folder of the root `all`, whose folder `media` the other root shows. */
  readonly all: string;
  readonly media: string;
}

const OVERLAPS: Overlap[] = [
  { name: "a root inside another root", sameNumbers: true, all: "all", media: "all/media" },
];
/**
 * Mounts need root and are made outside the test (docs/testing.md): one folder mounted twice, where no
 * rename leads across and a move copies, and an overlay, which gives the same files other numbers.
 */
const { FDASH_TEST_MOUNTED_ROOTS, FDASH_TEST_OVERLAY_ROOTS } = process.env;
for (const [name, folders] of [
  ["two mounts of one folder", FDASH_TEST_MOUNTED_ROOTS],
  ["an overlay and its upper folder", FDASH_TEST_OVERLAY_ROOTS],
] as const) {
  const [first, second] = folders?.split(":") ?? [];
  if (first === undefined || second === undefined) continue;
  const all = join(first, `overlap-${process.pid}`);
  const media = join(second, basename(all), "media");
  OVERLAPS.push({ name, sameNumbers: folders === FDASH_TEST_MOUNTED_ROOTS, all, media });
}

describe.each(OVERLAPS)("jobs on $name", { timeout: 60_000 }, ({ all, media, sameNumbers }) => {
  const roots: TestRoot[] = [
    { id: "all", folder: all },
    { id: "media", folder: media },
  ];
  const core = useTestedCore({ plugins: true, roots });
  /** A folder of its own for each case: an overlay mount may still show a name that is gone below it. */
  let own = "";
  let count = 0;
  const folder = (...names: string[]) => join(core().root("all"), "media", own, ...names);
  /** The same path through each root. */
  const inAll = (...names: string[]) => at("all", "media", own, ...names);
  const inMedia = (...names: string[]) => at("media", own, ...names);
  const read = (...names: string[]) => readFile(folder(...names), "utf8");

  beforeEach(async () => {
    count += 1;
    own = `case${count}`;
    await mkdir(folder("show", "s1"), { recursive: true });
    await writeFile(folder("a.txt"), "content");
    await writeFile(folder("show", "s1", "e1.mkv"), "episode");
  });
  afterAll(async () => {
    if (all !== "all") await rm(all, { recursive: true, force: true });
  });

  const run = async (operations: TestOperation[], policy: ConflictPolicyDto = "overwrite"): Promise<JobDto> =>
    stopped(core(), (await submitOperations(core(), operations, policy)).id);
  const refused = (job: JobDto) => expect([job.status, job.error?.code]).toEqual(["failed", "CYCLE"]);

  it("refuses to move or copy files and folders onto themselves, and loses none", async () => {
    // Without equal numbers the job finds out only when it writes, after a question.
    const policies = sameNumbers
      ? (["overwrite", "rename", "ask"] as const)
      : (["overwrite", "rename"] as const);
    for (const type of ["move", "copy"] as const) {
      for (const policy of policies) {
        refused(await run([{ type, from: inAll("a.txt"), to: inMedia("a.txt") }], policy));
        refused(await run([{ type, from: inMedia("show"), to: inAll("show") }], policy));
      }
    }
    expect((await readdir(folder())).sort()).toEqual(["a.txt", "show"]);
    expect(await read("a.txt")).toBe("content");
    expect(await read("show", "s1", "e1.mkv")).toBe("episode");
  });

  it("refuses a folder into itself through the other root or a link, before anything is made", async () => {
    // The target must be a folder, so the link is one above it. A junction needs no rights on Windows;
    // elsewhere the type is ignored.
    await mkdir(folder("show", "s1", "deep"));
    await symlink(join(core().media, own, "show", "s1"), join(core().media, own, "link"), "junction");
    for (const type of ["move", "copy"] as const) {
      refused(await run([{ type, from: inAll("show"), to: inMedia("show", "s1", "show") }]));
      refused(await run([{ type, from: inMedia("show"), to: inMedia("link", "deep", "show") }]));
      refused(await run([{ type, from: inAll(), to: inMedia("copy") }]));
    }
    expect((await readdir(folder("show", "s1"))).sort()).toEqual(["deep", "e1.mkv"]);
    expect(await readdir(folder("show", "s1", "deep"))).toEqual([]);
    expect((await readdir(folder())).sort()).toEqual(["a.txt", "link", "show"]);
  });

  it("still moves files and folders to other places through the other root", async () => {
    succeeded(
      await run([
        { type: "move", from: inAll("a.txt"), to: inMedia("show", "a.txt") },
        { type: "move", from: inMedia("show"), to: at("all", `moved-${own}`) },
      ]),
    );
    expect(await readdir(folder())).toEqual([]);
    expect(await readFile(join(core().root("all"), `moved-${own}`, "a.txt"), "utf8")).toBe("content");
    expect(await readFile(join(core().root("all"), `moved-${own}`, "s1", "e1.mkv"), "utf8")).toBe("episode");
  });

  describe.skipIf(CANNOT_CLOSE_FOLDERS)("with a target folder that cannot be written", () => {
    /** Runs the test while nothing can be made in the folder, only in `s1` below it. */
    async function whileClosed(target: string, test: () => Promise<void>): Promise<void> {
      await mkdir(join(target, "s1"), { recursive: true });
      await chmod(target, 0o555);
      try {
        await test();
      } finally {
        await chmod(target, 0o755);
      }
    }

    it("merges what goes into the folders below it", async () => {
      for (const type of ["copy", "move"] as const) {
        const target = folder(type);
        await whileClosed(target, async () => {
          succeeded(await run([{ type, from: inAll("show"), to: inMedia(type) }]));
          expect(await readdir(target)).toEqual(["s1"]);
          expect(await readdir(join(target, "s1"))).toEqual(["e1.mkv"]);
          expect(existsSync(folder("show"))).toBe(type === "copy");
        });
      }
    });

    it("still refuses a folder into itself before anything is made", async () => {
      const target = folder("show", "into");
      await whileClosed(target, async () => {
        for (const type of ["copy", "move"] as const)
          refused(await run([{ type, from: inAll("show"), to: inMedia("show", "into") }]));
        expect(await readdir(join(target, "s1"))).toEqual([]);
        expect(await read("show", "s1", "e1.mkv")).toBe("episode");
      });
    });
  });

  it("moves a hard link onto another one of the same file without losing it", async () => {
    await link(folder("a.txt"), folder("show", "a.txt"));
    succeeded(await run([{ type: "move", from: inAll("a.txt"), to: inMedia("show", "a.txt") }]));
    expect(existsSync(folder("a.txt"))).toBe(false);
    expect(await read("show", "a.txt")).toBe("content");
  });
});
