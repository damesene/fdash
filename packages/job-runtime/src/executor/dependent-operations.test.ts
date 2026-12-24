import { FakeClock, InMemoryRootRegistry, InMemoryVfs, testPath as p } from "@fdash-app/application/testing";
import { type ConflictPolicy, type Operation, unwrap } from "@fdash-app/domain";
import { describe, expect, it } from "vitest";
import { type Kill, KillableJob, killsOf, treeOf } from "../test-support/killed-plan.ts";

/**
 * Plans whose later operation deletes or replaces what an earlier one was to copy or move away first.
 * Killed anywhere and continued, with files of the user's put at a target meanwhile: no content may
 * be lost that an undisturbed run keeps.
 */
type Files = Readonly<Record<string, string>>;
type Put = readonly [path: string, content: string];

const TIME = 1_700_000_000_000;

function setup(files: Files) {
  const clock = new FakeClock(TIME + 100_000);
  const capabilities = { supportsSymlinks: true };
  const root = (id: string) => new InMemoryVfs({ rootId: id as never, clock, deviceId: id, capabilities });
  const media = root("media");
  const other = root("other");
  const put = (path: string, content: string) => {
    const [, id, name] = /^\/(media|other)(\/.*)$/.exec(path) ?? [];
    (id === "media" ? media : other).seedFile(name ?? "", content, content === "new" ? TIME + 10_000 : TIME);
  };
  for (const [path, content] of Object.entries(files)) put(path, content);
  const all = [media, other];
  return { clock, all, media, roots: new InMemoryRootRegistry(all), put };
}

const copy = (from: string, to: string): Operation => ({ type: "copy", from: p(from), to: p(to) });
const move = (from: string, to: string): Operation => ({ type: "move", from: p(from), to: p(to) });
const remove = (path: string): Operation => ({ type: "delete", path: p(path) });

interface Case {
  readonly name: string;
  readonly files: Files;
  readonly operations: Operation[];
  readonly policies: readonly ConflictPolicy[];
  /** What the user puts somewhere while the job is stopped. */
  readonly put?: Put;
  /** Contents that must be somewhere at the end. */
  readonly kept: readonly string[];
}

const CASES: readonly Case[] = [
  {
    name: "a copy under a taken name, then the original deleted",
    files: { "/media/a.txt": "ORIGINAL", "/media/keep/a.txt": "taken" },
    operations: [copy("/media/a.txt", "/media/keep/a.txt"), remove("/media/a.txt")],
    policies: ["rename"],
    kept: ["ORIGINAL", "taken"],
  },
  {
    name: "a move under a taken name, then its folder deleted",
    files: { "/media/in/a.txt": "ORIGINAL", "/media/in/junk": "junk", "/other/a.txt": "taken" },
    operations: [move("/media/in/a.txt", "/other/a.txt"), remove("/media/in")],
    policies: ["rename"],
    kept: ["ORIGINAL", "taken"],
  },
  {
    name: "a backup, then the original replaced",
    files: {
      "/media/a.txt": "ORIGINAL",
      "/media/new.txt": "new",
      "/media/junk/x": "1",
      "/media/junk/y": "2",
    },
    operations: [
      copy("/media/a.txt", "/media/a.bak"),
      move("/media/new.txt", "/media/a.txt"),
      remove("/media/junk"),
    ],
    policies: ["overwrite", "overwriteIfNewer"],
    kept: ["ORIGINAL"],
  },
  {
    name: "a file of the user's at the target of a copy, then the original deleted",
    files: { "/media/a.txt": "ORIGINAL", "/other/b": "b" },
    operations: [copy("/media/a.txt", "/other/a.txt"), remove("/media/a.txt")],
    policies: ["skip", "rename", "overwriteIfNewer"],
    put: ["/other/a.txt", "USERFILE"],
    kept: ["ORIGINAL", "USERFILE"],
  },
  {
    name: "a file of the user's in the target of a copied folder, then the folder's parent deleted",
    files: { "/media/in/docs/a.txt": "ORIGINAL", "/media/in/docs/b.txt": "second", "/other/b": "b" },
    operations: [copy("/media/in/docs", "/other/docs"), remove("/media/in")],
    policies: ["skip", "rename", "overwriteIfNewer"],
    put: ["/other/docs/a.txt", "USERFILE"],
    kept: ["ORIGINAL", "USERFILE", "second"],
  },
  {
    name: "a file of the user's at the target of a backup, then the original replaced",
    files: { "/media/a.txt": "ORIGINAL", "/media/new/a.txt": "new" },
    operations: [copy("/media/a.txt", "/media/a.bak"), move("/media/new/a.txt", "/media/a.txt")],
    policies: ["overwriteIfNewer"],
    put: ["/media/a.bak", "USERFILE"],
    kept: ["ORIGINAL", "USERFILE"],
  },
];

describe.each(["resume", "retry"] as const)("operations that rely on earlier ones, in a %s", (how) => {
  for (const { name, files, operations, policies, put, kept } of CASES) {
    it.each(policies)(`lose nothing: ${name} (%s)`, async (policy) => {
      const plain = new KillableJob(setup(files), operations, { policy });
      expect((await plain.run())?.status).toBe("succeeded");
      const again: (Kill | undefined)[] = [undefined, { at: 1, when: "after" }, { at: 2, when: "after" }];
      for (const kill of killsOf(plain.changes)) {
        for (const second of again) {
          const env = setup(files);
          const job = new KillableJob(env, operations, { policy });
          await job.run(kill);
          // Where the copy was made already, the user keeps it.
          const taken = put !== undefined && put[0] in (await treeOf(env.all));
          if (put !== undefined && !taken) env.put(...put);
          let outcome: Awaited<ReturnType<KillableJob["run"]>>;
          for (const next of second === undefined ? [undefined] : [second, undefined]) {
            if (how === "retry" && (await job.retry()) !== "started") break;
            outcome = await job.run(next);
            if (outcome !== undefined) break;
          }
          if (outcome !== undefined)
            expect([kill, second, outcome.status]).toEqual([kill, second, "succeeded"]);
          const left = Object.values(await treeOf(env.all));
          const wanted = taken ? kept.filter((content) => content !== put[1]) : kept;
          const lost = wanted.filter((content) => !left.includes(`file ${content}`));
          expect([kill, second, lost]).toEqual([kill, second, []]);
        }
      }
    });
  }

  it("tells what it kept", async () => {
    const env = setup({ "/media/a.txt": "ORIGINAL" });
    const operations = [copy("/media/a.txt", "/other/a.txt"), remove("/media/a.txt")];
    const job = new KillableJob(env, operations, { policy: "skip" });
    await job.run({ at: 1, when: "before" });
    env.put("/other/a.txt", "USERFILE");
    if (how === "retry") expect(await job.retry()).toBe("started");
    expect(await job.run()).toMatchObject({
      status: "succeeded",
      result: {
        itemsSkipped: 2,
        warnings: [
          "Kept, because an earlier step left it or an item in it alone, or its copy was changed or removed: /media/a.txt",
        ],
      },
    });
  });
});

describe("an item the job itself could not take, in an undisturbed run", () => {
  /** A link that leads nowhere on the other root, so it is skipped with a warning. */
  async function withLink(files: Files, link: string) {
    const env = setup(files);
    unwrap(await env.media.symlink(p(link), p("/media/real")));
    return env;
  }
  const skipped = (path: string) => `Skipped a link whose target is outside the target's root: ${path}`;
  const kept = (path: string) =>
    `Kept, because an earlier step left it or an item in it alone, or its copy was changed or removed: ${path}`;
  const run = async (env: Awaited<ReturnType<typeof withLink>>, operations: Operation[]) =>
    new KillableJob(env, operations, { policy: "overwrite" }).run();

  it.each(["copy", "move"] as const)("is not deleted later (%s)", async (type) => {
    const env = await withLink({ "/media/real": "r" }, "/media/link");
    const operations = [
      { type, from: p("/media/link"), to: p("/other/link") } as const,
      remove("/media/link"),
    ];
    expect(await run(env, operations)).toEqual({
      status: "succeeded",
      result: { itemsSkipped: 2, warnings: [skipped("/media/link"), kept("/media/link")] },
    });
    expect(await treeOf(env.all)).toEqual({ "/media/link": "symlink", "/media/real": "file r" });
  });

  it("stays with its folder when that is deleted", async () => {
    const env = await withLink({ "/media/real": "r", "/media/in/docs/a.txt": "a" }, "/media/in/docs/link");
    const outcome = await run(env, [copy("/media/in/docs", "/other/docs"), remove("/media/in")]);
    expect(outcome?.result.warnings).toEqual([skipped("/media/in/docs/link"), kept("/media/in")]);
    expect(await treeOf(env.all)).toMatchObject({
      "/media/in/docs/link": "symlink",
      "/media/in/docs/a.txt": "file a",
      "/other/docs/a.txt": "file a",
    });
  });

  it("is not replaced, and what should have replaced it is not deleted either", async () => {
    const env = await withLink({ "/media/real": "r", "/media/new/link": "new" }, "/media/link");
    const operations = [
      copy("/media/link", "/other/link"),
      move("/media/new/link", "/media/link"),
      remove("/media/new"),
    ];
    const outcome = await run(env, operations);
    expect(outcome).toEqual({
      status: "succeeded",
      result: {
        itemsSkipped: 3,
        warnings: [skipped("/media/link"), kept("/media/link"), kept("/media/new")],
      },
    });
    expect(await treeOf(env.all)).toMatchObject({
      "/media/link": "symlink",
      "/media/new/link": "file new",
    });
  });
});

it("deletes an item the conflict policy skipped in an undisturbed run, because the plan says so", async () => {
  const env = setup({ "/media/a.txt": "ORIGINAL", "/other/a.txt": "taken" });
  const operations = [copy("/media/a.txt", "/other/a.txt"), remove("/media/a.txt")];
  const job = new KillableJob(env, operations, { policy: "skip" });
  expect((await job.run())?.status).toBe("succeeded");
  expect(await treeOf(env.all)).toEqual({ "/other/a.txt": "file taken" });
});
