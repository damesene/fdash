import { FakeClock, InMemoryRootRegistry, InMemoryVfs, testPath as p } from "@fdash-app/application/testing";
import { type ConflictPolicy, domainError, type Operation, unwrap } from "@fdash-app/domain";
import { describe, expect, it } from "vitest";
import { type Kill, KillableJob, killsOf, treeOf } from "../test-support/killed-plan.ts";
import { KILL_CASES, KILL_FILES } from "../test-support/killed-plan-cases.ts";

/**
 * Between two attempts the user removes, moves or edits what the first one had finished. A continued
 * job must see it: it neither reports a copy that is gone, nor removes the last original of one.
 */
const TIME = 1_700_000_000_000;

function roots() {
  const clock = new FakeClock(TIME + 100_000);
  const capabilities = { supportsSymlinks: true };
  const root = (id: string) => new InMemoryVfs({ rootId: id as never, clock, deviceId: id, capabilities });
  const all = [root("media"), root("backup")] as const;
  const [media, backup] = all;
  return { clock, all, media, backup, roots: new InMemoryRootRegistry([...all]) };
}

function setup(files: Readonly<Record<string, string>>) {
  const env = roots();
  for (const [path, content] of Object.entries(files)) {
    const [, id, name] = /^\/(media|backup)(\/.*)$/.exec(path) ?? [];
    (id === "media" ? env.media : env.backup).seedFile(name ?? "", content, TIME);
  }
  return env;
}

const copy = (from: string, to: string): Operation => ({ type: "copy", from: p(from), to: p(to) });
const move = (from: string, to: string): Operation => ({ type: "move", from: p(from), to: p(to) });
const remove = (path: string): Operation => ({ type: "delete", path: p(path) });

/** Makes a file unreadable, as a disk or a program that holds it does; answers its repair. */
function unreadable(vfs: InMemoryVfs, path: string): () => void {
  const read = vfs.read.bind(vfs);
  vfs.read = async (...args) =>
    args[0].toString() === path
      ? { ok: false, error: domainError("PERMISSION_DENIED", "Held") }
      : read(...args);
  return () => {
    vfs.read = read;
  };
}

const KEPT =
  "Kept, because an earlier step left it or an item in it alone, or its copy was changed or removed: ";

describe.each(["resume", "retry"] as const)("a %s after the results of the job were changed", (how) => {
  const goOn = async (job: KillableJob) => {
    if (how === "retry") expect(await job.retry()).toBe("started");
    return job.run();
  };

  it.each([
    ["one folder", [copy("/media/docs", "/backup/docs")]],
    ["one operation per file", undefined],
  ])("copies what is gone again after an ordinary failure: %s", async (_, whole) => {
    const names = Array.from({ length: 30 }, (__, n) => `f${String(n).padStart(2, "0")}.txt`);
    const env = setup(Object.fromEntries(names.map((name) => [`/media/docs/${name}`, `content of ${name}`])));
    unwrap(await env.backup.mkdir(p("/backup/docs")));
    const repair = unreadable(env.media, "/media/docs/f29.txt");
    const operations = whole ?? names.map((name) => copy(`/media/docs/${name}`, `/backup/docs/${name}`));
    const job = new KillableJob(env, [...operations, remove("/media/docs")], { policy: "skip" });
    expect((await job.run())?.status).toBe("failed");
    for (const name of names.slice(0, 28))
      unwrap(await env.backup.remove(p(`/backup/docs/${name}`), { recursive: false }));
    repair();
    expect(await goOn(job)).toEqual({ status: "succeeded", result: {} });
    for (const name of names) expect(env.backup.readText(`/docs/${name}`)).toBe(`content of ${name}`);
    expect(env.media.readText("/docs/f00.txt")).toBeUndefined();
  });

  /** Killed while it deletes `/media/junk`, after the first operation was done and reported. */
  const stopped = async (first: Operation, files: Readonly<Record<string, string>> = {}) => {
    const env = setup({ "/media/a.txt": "ORIGINAL", "/media/junk/x": "x", "/backup/b": "b", ...files });
    const job = new KillableJob(env, [first, remove("/media/junk"), remove("/media/a.txt")], {
      policy: "overwrite",
    });
    await job.run({ at: 3, when: "after" });
    expect(env.media.readText("/junk/x")).toBeUndefined();
    return { env, job };
  };

  it("copies again before the original is deleted", async () => {
    const { env, job } = await stopped(copy("/media/a.txt", "/backup/a.txt"));
    unwrap(await env.backup.remove(p("/backup/a.txt"), { recursive: false }));
    expect(await goOn(job)).toEqual({ status: "succeeded", result: {} });
    expect(await treeOf(env.all)).toEqual({ "/backup/b": "file b", "/backup/a.txt": "file ORIGINAL" });
  });

  it("leaves an edited copy alone and keeps the original", async () => {
    const { env, job } = await stopped(copy("/media/a.txt", "/backup/a.txt"));
    env.backup.editFile("/a.txt", "MY NOTES", TIME + 60_000);
    expect(await goOn(job)).toEqual({
      status: "succeeded",
      result: { itemsSkipped: 1, warnings: [`${KEPT}/media/a.txt`] },
    });
    expect(await treeOf(env.all)).toMatchObject({
      "/media/a.txt": "file ORIGINAL",
      "/backup/a.txt": "file MY NOTES",
    });
  });

  it("makes a folder and a written file again", async () => {
    const env = setup({ "/media/junk/x": "x", "/media/junk/y": "y" });
    const content = new TextEncoder().encode("note");
    const operations: Operation[] = [
      { type: "mkdir", path: p("/backup/new") },
      { type: "writeFile", path: p("/backup/new/note"), content },
      remove("/media/junk"),
    ];
    const job = new KillableJob(env, operations);
    await job.run({ at: 4, when: "after" });
    unwrap(await env.backup.remove(p("/backup/new"), { recursive: true }));
    expect(await goOn(job)).toEqual({ status: "succeeded", result: {} });
    expect(await treeOf(env.all)).toEqual({ "/backup/new": "directory", "/backup/new/note": "file note" });
  });

  it("follows a copy that a later step moved on", async () => {
    const env = setup({ "/media/a.txt": "ORIGINAL", "/media/junk/x": "x", "/media/junk/y": "y" });
    const operations = [
      copy("/media/a.txt", "/media/b.txt"),
      move("/media/b.txt", "/backup/b.txt"),
      remove("/media/junk"),
      remove("/media/a.txt"),
    ];
    const job = new KillableJob(env, operations);
    // Two changes make the copy, three move it on, the next one deletes.
    await job.run({ at: 6, when: "after" });
    unwrap(await env.backup.remove(p("/backup/b.txt"), { recursive: false }));
    expect(await goOn(job)).toMatchObject({ status: "succeeded", result: { itemsSkipped: 1 } });
    expect(await treeOf(env.all)).toEqual({ "/media/a.txt": "file ORIGINAL" });
  });

  const GONE = "Made before, but gone now, and cannot be made again: ";
  const twice = [copy("/media/a.txt", "/backup/b.txt"), copy("/backup/b.txt", "/backup/c.txt")];
  const renamed = [
    copy("/media/a.txt", "/backup/c.txt"),
    { type: "rename", path: p("/media/a.txt"), newName: "z.txt" as never } as const,
    remove("/media/junk"),
    remove("/media/z.txt"),
  ];
  const withJunk = { "/media/a.txt": "ORIGINAL", "/media/junk/x": "x", "/media/junk/y": "y" };

  // `at`: two changes make each copy, one renames, the next one deletes the first file of the folder.
  it.each([
    {
      name: "a copy of a copy, both removed",
      operations: [...twice, remove("/media/junk")],
      at: 5,
      removed: ["b.txt", "c.txt"],
      kept: [],
      left: { "/media/a.txt": "file ORIGINAL", "/backup/b.txt": "file ORIGINAL" },
    },
    {
      name: "a copy of a copy, both removed, both sources to be deleted",
      operations: [...twice, remove("/media/junk"), remove("/media/a.txt"), remove("/backup/b.txt")],
      at: 5,
      removed: ["b.txt", "c.txt"],
      kept: ["/backup/b.txt"],
      left: { "/backup/b.txt": "file ORIGINAL" },
    },
    {
      name: "a copy of a copy that the plan has deleted, the first source to be deleted",
      operations: [...twice, remove("/backup/b.txt"), remove("/media/junk"), remove("/media/a.txt")],
      at: 6,
      removed: ["c.txt"],
      kept: ["/media/a.txt"],
      left: { "/media/a.txt": "file ORIGINAL" },
    },
    {
      name: "a copy whose source was renamed and is to be deleted",
      operations: renamed,
      at: 4,
      removed: ["c.txt"],
      kept: ["/media/z.txt"],
      left: { "/media/z.txt": "file ORIGINAL" },
    },
  ])("keeps the source of a copy that is gone and cannot be made again: $name", async (test) => {
    const env = setup(withJunk);
    const job = new KillableJob(env, test.operations);
    await job.run({ at: test.at, when: "after" });
    expect(env.media.readText("/junk/x")).toBeUndefined();
    for (const name of test.removed)
      unwrap(await env.backup.remove(p(`/backup/${name}`), { recursive: false }));
    expect(await goOn(job)).toMatchObject({
      status: "succeeded",
      result: { warnings: [`${GONE}/backup/c.txt`, ...test.kept.map((path) => KEPT + path)] },
    });
    expect(await treeOf(env.all)).toEqual(test.left);
  });

  it("keeps a renamed source whose copy was edited", async () => {
    const env = setup(withJunk);
    const job = new KillableJob(env, renamed);
    await job.run({ at: 4, when: "after" });
    env.backup.editFile("/c.txt", "MY NOTES", TIME + 60_000);
    expect(await goOn(job)).toMatchObject({ status: "succeeded", result: { itemsSkipped: 1 } });
    expect(await treeOf(env.all)).toEqual({
      "/media/z.txt": "file ORIGINAL",
      "/backup/c.txt": "file MY NOTES",
    });
  });

  it.each(["overwrite", "overwriteIfNewer"] as const)(
    "does not move a new file over the only copy of the one it follows (%s)",
    async (policy) => {
      const env = setup({ "/media/app.log": "OLD LOG" });
      const job = new KillableJob(env, [move("/media/app.log", "/backup/app.log")], { policy });
      // The source was removed, and nobody heard of it.
      await job.run({ at: 3, when: "after" });
      env.media.seedFile("/app.log", "new log", TIME + 60_000);
      if (how === "retry" && (await job.retry()) === "nothingLeft") return;
      expect((await job.run())?.status).toBe("succeeded");
      expect(await treeOf(env.all)).toEqual({
        "/media/app.log": "file new log",
        "/backup/app.log": "file OLD LOG",
      });
    },
  );

  it("knows a skip that was reported right before a delete", async () => {
    const env = setup({ "/media/a.txt": "ORIGINAL", "/backup/a.txt": "taken" });
    const operations = [
      move("/media/a.txt", "/backup/a.txt"),
      remove("/media/missing"),
      remove("/backup/a.txt"),
    ];
    const job = new KillableJob(env, operations, { policy: "skip" });
    await job.run({ at: 1, when: "after" });
    expect(await treeOf(env.all)).toEqual({ "/media/a.txt": "file ORIGINAL" });
    if (how === "retry") {
      // Every step has an end that shows, so there is nothing to retry.
      if ((await job.retry()) !== "started") return;
    }
    expect(await job.run()).toMatchObject({ status: "succeeded", result: { itemsSkipped: 1 } });
    expect(await treeOf(env.all)).toEqual({ "/media/a.txt": "file ORIGINAL" });
  });

  it("goes on after a folder that kept a skipped item was deleted", async () => {
    const env = setup({
      "/media/docs/a.txt": "ORIGINAL",
      "/media/docs/b.txt": "b",
      "/backup/docs/a.txt": "taken",
      "/media/junk/x": "x",
      "/media/junk/y": "y",
    });
    const operations = [move("/media/docs", "/backup/docs"), remove("/media/docs"), remove("/media/junk")];
    const plain = new KillableJob(env, operations, { policy: "skip" });
    expect((await plain.run())?.status).toBe("succeeded");
    const again = setup({
      "/media/docs/a.txt": "ORIGINAL",
      "/media/docs/b.txt": "b",
      "/backup/docs/a.txt": "taken",
      "/media/junk/x": "x",
      "/media/junk/y": "y",
    });
    const job = new KillableJob(again, operations, { policy: "skip" });
    await job.run({ at: plain.changes - 1, when: "after" });
    expect(await goOn(job)).toEqual({ status: "succeeded", result: { itemsSkipped: 1 } });
    expect(await treeOf(again.all)).toEqual(await treeOf(env.all));
  });
});

/** What the user does to one item the job made. */
const ACTS = {
  removes: (vfs: InMemoryVfs, name: string) => vfs.remove(p(name), { recursive: false }),
  moves: (vfs: InMemoryVfs, name: string) =>
    vfs.rename(p(name), p(`/${vfs.root.rootId}/elsewhere`), { overwrite: false }),
  edits: async (vfs: InMemoryVfs, name: string) =>
    vfs.editFile(name.slice(`/${vfs.root.rootId}`.length), "EDITED", TIME + 90_000),
} as const;

const RELYING: readonly {
  readonly name: string;
  readonly operations: Operation[];
  policy?: ConflictPolicy;
}[] = [
  {
    name: "a copied folder deleted",
    operations: [copy("/media/Docs", "/backup/new"), remove("/media/Docs")],
  },
  {
    name: "copies, then the originals replaced and deleted",
    operations: [
      copy("/media/one", "/backup/one"),
      copy("/media/two", "/backup/two"),
      move("/media/Docs/a.txt", "/media/one"),
      remove("/media/two"),
      remove("/media/Docs"),
    ],
    policy: "overwrite",
  },
  {
    name: "a copy of a copy, then the original deleted",
    operations: [
      copy("/media/one", "/media/other/one"),
      copy("/media/other/one", "/backup/one"),
      remove("/media/one"),
    ],
  },
];

describe.each(["removes", "moves", "edits"] as const)("a killed job when the user %s a result", (act) => {
  const seeded = () => {
    const env = roots();
    for (const id of ["media", "backup"] as const) {
      for (const { path, content, mtimeMs } of KILL_FILES[id].files) env[id].seedFile(path, content, mtimeMs);
      for (const path of KILL_FILES[id].folders) env[id].seedDir(path);
    }
    return env;
  };
  const contentsOf = async (env: ReturnType<typeof roots>) => new Set(Object.values(await treeOf(env.all)));

  for (const { name, operations, ...options } of [...RELYING, ...KILL_CASES]) {
    it(`loses nothing that was still there: ${name}`, async () => {
      const plain = seeded();
      const before = await treeOf(plain.all);
      const whole = new KillableJob(plain, operations, options);
      await whole.run();
      const wanted = [...(await contentsOf(plain))].filter((item) => item.startsWith("file "));
      let acted = 0;
      for (const how of ["resume", "retry"] as const) {
        for (const kill of killsOf(whole.changes)) {
          const stopped = async () => {
            const env = seeded();
            const job = new KillableJob(env, operations, options);
            await job.run(kill);
            return { env, job, tree: await treeOf(env.all) };
          };
          const { tree } = await stopped();
          const made = Object.keys(tree).filter((path) => tree[path] !== before[path]);
          for (const path of made.filter((at) => tree[at]?.startsWith("file "))) {
            const { env, job } = await stopped();
            await ACTS[act](path.startsWith("/media/") ? env.media : env.backup, path);
            const there = await contentsOf(env);
            acted += 1;
            if (how === "retry" && (await job.retry()) !== "started") continue;
            const outcome = await job.run();
            const left = await contentsOf(env);
            const lost = wanted.filter((item) => there.has(item) && !left.has(item));
            expect([how, kill satisfies Kill, path, outcome?.status, lost]).toEqual([
              how,
              kill,
              path,
              outcome?.status,
              [],
            ]);
          }
        }
      }
      expect(acted).toBeGreaterThan(0);
    });
  }
});
