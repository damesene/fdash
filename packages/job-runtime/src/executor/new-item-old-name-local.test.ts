import { appendFileSync, lstatSync, mkdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { testPath as p } from "@fdash-app/application/testing";
import { type Operation, unwrap } from "@fdash-app/domain";
import { describe, expect, it } from "vitest";
import { filesOf, type Kill, KillableJob, killsOf } from "../test-support/killed-plan.ts";
import { localRoots } from "../test-support/local-plan.ts";

/**
 * `new-item-old-name` on a real disk, with a file number that the filesystem itself gave to the new
 * file (ext4 does so at once, NTFS never). Where it does not, the case is reported as skipped after
 * its checks, because it then proves less than it says.
 */
const MOVE: Operation = { type: "move", from: p("/media/app.log"), to: p("/backup/app.log") };
const SECOND: Operation = { type: "move", from: p("/media/b.log"), to: p("/backup/b.log") };
/** New files made until one gets the number; NTFS never gives one again. */
const TRIES = process.platform === "win32" ? 0 : 200;

function setup() {
  const local = localRoots("old-name", { apart: true });
  const filler = join(local.path, "filler");
  mkdirSync(filler);
  const all = local.roots.list().map((root) => unwrap(local.roots.provider(root.path.rootId)));
  return {
    clock: { now: () => Date.now() },
    all,
    roots: local.roots,
    tree: () => local.tree(),
    path: local.path,
    file: join(local.path, "media", "app.log"),
    filler,
    remove: () => local.remove(),
  };
}

/** Writes a file at once, so its creation and change time are equal, or adds to it later. */
async function write(file: string, content: string, grown: boolean): Promise<void> {
  if (!grown) {
    writeFileSync(file, content);
    return;
  }
  writeFileSync(file, content.slice(0, 3));
  // File times move in steps of some milliseconds.
  const { ctimeNs } = lstatSync(file, { bigint: true });
  do {
    await new Promise((resolve) => setTimeout(resolve, 5));
    writeFileSync(file, content.slice(0, 3));
    appendFileSync(file, content.slice(3));
  } while (lstatSync(file, { bigint: true }).ctimeNs === ctimeNs);
}

/** Writes the file until it has the number `ino`, which a deleted one had; false when it never gets it. */
async function writeWithNumber(
  { file, filler }: ReturnType<typeof setup>,
  content: string,
  grown: boolean,
  ino: bigint,
): Promise<boolean> {
  const reused = () => lstatSync(file, { bigint: true }).ino === ino;
  await write(file, content, grown);
  for (let tries = 0; tries < TRIES && !reused(); tries += 1) {
    rmSync(file);
    // Takes the number the last one had, so that the next one gets another.
    writeFileSync(join(filler, String(tries)), "");
    await write(file, content, grown);
  }
  return reused();
}

const NOT_REUSED = "This filesystem did not give the number of the deleted file to a new one";

describe.each(["resume", "retry"] as const)("a %s of a move on real disks whose source is gone", (how) => {
  for (const policy of ["overwrite", "overwriteIfNewer"] as const) {
    it.for([
      { old: false, now: false },
      { old: false, now: true },
      { old: true, now: false },
      { old: true, now: true },
    ])(
      `leaves a new file with the old number alone (${policy}, old one grew: $old, new one grew: $now)`,
      { timeout: 30_000 },
      async ({ old, now }, { skip }) => {
        const env = setup();
        try {
          await write(env.file, "OLD LOG", old);
          const { ino } = lstatSync(env.file, { bigint: true });
          const job = new KillableJob(env, [MOVE], { policy });
          await job.run({ at: 3, when: "after" });
          expect(await filesOf(env)).toEqual({ "/backup/app.log": "file OLD LOG" });
          const reused = await writeWithNumber(env, "a new log", now, ino);
          if (how === "retry") expect(await job.retry()).toBe("started");
          const outcome = await job.run();
          expect(await filesOf(env)).toEqual({
            "/media/app.log": "file a new log",
            "/backup/app.log": "file OLD LOG",
          });
          expect(outcome).toMatchObject({ status: "succeeded" });
          expect(outcome?.result.warnings).toHaveLength(1);
          if (!reused) skip(NOT_REUSED);
        } finally {
          env.remove();
        }
      },
    );
  }

  it.for(
    (["overwrite", "overwriteIfNewer"] as const).flatMap((policy) =>
      (["touched", "edited"] as const).map((copy) => ({ policy, copy })),
    ),
  )(
    "leaves a new file alone when the user $copy the copy ($policy)",
    { timeout: 30_000 },
    async ({ policy, copy }, { skip }) => {
      const env = setup();
      try {
        await write(env.file, "OLD LOG", false);
        const { ino } = lstatSync(env.file, { bigint: true });
        const job = new KillableJob(env, [MOVE], { policy });
        await job.run({ at: 3, when: "after" });
        const there = join(env.path, "backup", "app.log");
        if (copy === "touched") utimesSync(there, 1_600_000_000, 1_600_000_000);
        else appendFileSync(there, " and a note");
        const reused = await writeWithNumber(env, "a new log", false, ino);
        if (how === "retry") expect(await job.retry()).toBe("started");
        const outcome = await job.run();
        expect(await filesOf(env)).toEqual({
          "/media/app.log": "file a new log",
          "/backup/app.log": copy === "touched" ? "file OLD LOG" : "file OLD LOG and a note",
        });
        expect(outcome).toMatchObject({ status: "succeeded" });
        expect(outcome?.result.warnings).toHaveLength(1);
        if (!reused) skip(NOT_REUSED);
      } finally {
        env.remove();
      }
    },
  );

  // The first file is copied, the second one is on its way: the job still removes the first source.
  it.for([
    { policy: "overwrite", next: "a new file" },
    { policy: "overwriteIfNewer", next: "a new file" },
    { policy: "overwrite", next: "nothing" },
  ] as const)(
    "loses nothing of a cancelled move over a file of the same size and time, then $next ($policy)",
    { timeout: 30_000 },
    async ({ policy, next }, { skip }) => {
      let gone = 0;
      let notReused = false;
      const attempt = async (kill?: Kill): Promise<number> => {
        const env = setup();
        try {
          writeFileSync(join(env.path, "backup", "app.log"), "OLD COP");
          utimesSync(join(env.path, "backup", "app.log"), 1_600_000_000, 1_600_000_000);
          await write(env.file, "OLD LOG", false);
          utimesSync(env.file, 1_600_000_001, 1_600_000_001);
          await write(join(env.path, "media", "b.log"), "SECOND", false);
          const { ino } = lstatSync(env.file, { bigint: true });
          const job = new KillableJob(env, [MOVE, SECOND], { policy });
          await job.run(kill, 3);
          if (kill === undefined) return job.changes;
          const left = await filesOf(env);
          const taken = left["/media/app.log"] === undefined;
          if (taken) gone += 1;
          if (taken && next === "a new file" && !(await writeWithNumber(env, "a new log", false, ino)))
            notReused = true;
          if (how === "resume" || (await job.retry()) === "started") {
            expect([kill, await job.run()]).toMatchObject([kill, { status: "succeeded" }]);
          }
          const now = await filesOf(env);
          // A copy cut off before it was recorded as made may stay at both places, as before.
          if (policy === "overwriteIfNewer" && now["/media/app.log"] === "file OLD LOG") {
            delete now["/media/app.log"];
          }
          expect([kill, now]).toEqual([
            kill,
            {
              ...(taken && next === "a new file" ? { "/media/app.log": "file a new log" } : {}),
              "/backup/app.log": "file OLD LOG",
              "/backup/b.log": "file SECOND",
            },
          ]);
          return 0;
        } finally {
          env.remove();
        }
      };
      for (const kill of killsOf(await attempt())) await attempt(kill);
      expect(gone).toBeGreaterThan(0);
      if (notReused) skip(NOT_REUSED);
    },
  );

  it.each(["overwrite", "overwriteIfNewer", "skip"] as const)(
    "takes an untouched source written at once without a warning after every kill (%s)",
    async (policy) => {
      const attempt = async (kill?: Kill) => {
        const env = setup();
        try {
          await write(env.file, "OLD LOG", false);
          const job = new KillableJob(env, [MOVE], { policy });
          await job.run(kill);
          if (kill === undefined) return job.changes;
          if (how === "resume" || (await job.retry()) === "started") {
            expect([kill, await job.run()]).toEqual([kill, { status: "succeeded", result: {} }]);
          }
          expect([kill, await filesOf(env)]).toEqual([kill, { "/backup/app.log": "file OLD LOG" }]);
          return 0;
        } finally {
          env.remove();
        }
      };
      for (const kill of killsOf(await attempt())) await attempt(kill);
    },
    30_000,
  );
});
