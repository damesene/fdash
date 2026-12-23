import { FakeClock, InMemoryRootRegistry, InMemoryVfs, testPath as p } from "@fdash-app/application/testing";
import type { ConflictPolicy, ConflictResolution, Operation } from "@fdash-app/domain";
import { describe, expect, it } from "vitest";
import { type Kill, KillableJob, treeOf } from "../test-support/killed-plan.ts";

/**
 * Workers killed around every single change they make: the resumed job must end as if it had never
 * stopped, with the same files under the same names.
 */
const move = (from: string, to: string): Operation => ({ type: "move", from: p(from), to: p(to) });
const copy = (from: string, to: string): Operation => ({ type: "copy", from: p(from), to: p(to) });
const rename = (path: string, newName: string): Operation => ({
  type: "rename",
  path: p(path),
  newName: newName as never,
});
const remove = (path: string): Operation => ({ type: "delete", path: p(path) });
const mkdir = (path: string): Operation => ({ type: "mkdir", path: p(path) });
const write = (path: string, text: string): Operation => ({
  type: "writeFile",
  path: p(path),
  content: new TextEncoder().encode(text),
});

function setup(caseSensitive = true) {
  const clock = new FakeClock(100_000);
  const capabilities = { supportsSymlinks: true, caseSensitive };
  const media = new InMemoryVfs({ rootId: "media" as never, clock, capabilities })
    .seedFile("/one", "FIRST", 10_000)
    .seedFile("/two", "SECOND", 20_000)
    .seedFile("/Docs/a.txt", "aaaa", 30_000)
    .seedFile("/Docs/b.txt", "bb", 40_000)
    .seedFile("/Docs/sub/c.txt", "c", 50_000)
    .seedDir("/Docs/empty")
    .seedDir("/other");
  const backup = new InMemoryVfs({ rootId: "backup" as never, clock, capabilities })
    // The same size and time as what replaces it.
    .seedFile("/a.txt", "AAAA", 30_000)
    .seedFile("/full/a.txt", "AAAA", 30_000)
    .seedFile("/full/sub/c.txt", "older", 1_000);
  return { clock, media, backup, all: [media, backup], roots: new InMemoryRootRegistry([media, backup]) };
}

interface Case {
  readonly name: string;
  readonly operations: Operation[];
  readonly policy?: ConflictPolicy;
  readonly answer?: ConflictResolution;
  readonly caseSensitive?: boolean;
}

const CASES: Case[] = [
  {
    name: "a name taken over by the next file",
    operations: [rename("/media/one", "three"), rename("/media/two", "one")],
    policy: "overwrite",
  },
  {
    name: "two names swapped on one device",
    operations: [
      move("/media/one", "/media/other/t"),
      move("/media/two", "/media/one"),
      move("/media/other/t", "/media/two"),
    ],
    policy: "overwrite",
  },
  {
    name: "a name taken over across devices",
    operations: [
      move("/media/one", "/backup/one"),
      move("/media/two", "/media/one"),
      move("/backup/a.txt", "/media/two"),
    ],
    policy: "overwrite",
  },
  {
    name: "a folder name taken over by another folder",
    operations: [
      rename("/media/Docs", "Old"),
      mkdir("/media/Docs"),
      write("/media/Docs/new.txt", "new"),
      move("/media/other", "/media/Docs/other"),
    ],
  },
  {
    name: "a deleted name used again",
    operations: [remove("/media/one"), move("/media/two", "/media/one"), remove("/backup/full")],
  },
  {
    name: "a moved file deleted at its new place",
    operations: [move("/media/one", "/media/other/x"), remove("/media/other/x"), remove("/media/Docs")],
  },
  {
    name: "a moved file over one of the same size and time",
    operations: [move("/media/Docs/a.txt", "/backup/a.txt")],
    policy: "overwrite",
  },
  {
    name: "a folder moved across devices",
    operations: [move("/media/Docs", "/backup/Docs"), move("/media/one", "/backup/Docs/one")],
  },
  {
    name: "a folder merged into another across devices",
    operations: [move("/media/Docs", "/backup/full")],
    policy: "overwrite",
  },
  {
    name: "a folder merged with skipped files",
    operations: [move("/media/Docs", "/backup/full")],
    policy: "skip",
  },
  {
    name: "a folder merged with numbered names",
    operations: [copy("/media/Docs", "/backup/full"), move("/media/one", "/backup/a.txt")],
    policy: "rename",
  },
  {
    name: "answered questions",
    operations: [move("/media/Docs", "/backup/full"), copy("/media/two", "/backup/a.txt")],
    answer: "rename",
  },
  {
    name: "a folder renamed to another case of its name",
    operations: [move("/media/Docs", "/media/docs"), rename("/media/one", "ONE")],
    caseSensitive: false,
  },
];

describe("a job whose worker is killed at any point", () => {
  for (const { name, operations, caseSensitive, ...options } of CASES) {
    it(`ends the same after a resume: ${name}`, async () => {
      const plain = setup(caseSensitive);
      const whole = new KillableJob(plain, operations, options);
      expect(await whole.run()).toMatchObject({ status: "succeeded" });
      const expected = await treeOf(plain.all);

      const kills: Kill[] = Array.from({ length: whole.changes }, (_, index) => index + 1).flatMap((at) => [
        { at, when: "before" as const },
        { at, when: "after" as const },
      ]);
      for (const first of kills) {
        // Killed once, and once more at the beginning of the resumed run.
        for (const second of [
          undefined,
          { at: 1, when: "after" as const },
          { at: 3, when: "after" as const },
        ]) {
          const env = setup(caseSensitive);
          const job = new KillableJob(env, operations, options);
          await job.run(first);
          if (second !== undefined) await job.run(second);
          const outcome = await job.run();
          expect([first, second, outcome?.status, outcome]).toMatchObject([first, second, "succeeded", {}]);
          expect([first, second, await treeOf(env.all)]).toEqual([first, second, expected]);
        }
      }
    });
  }
});
