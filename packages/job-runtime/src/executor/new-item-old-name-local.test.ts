import { appendFileSync, lstatSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { testPath as p } from "@fdash-app/application/testing";
import { type Operation, unwrap } from "@fdash-app/domain";
import { describe, expect, it } from "vitest";
import { filesOf, KillableJob, killsOf } from "../test-support/killed-plan.ts";
import { localRoots } from "../test-support/local-plan.ts";

/**
 * `new-item-old-name` on a real disk, with a file number that the filesystem itself gave to the new
 * file (ext4 does so at once, NTFS never). Where it does not, the case is reported as skipped after
 * its checks, because it then proves less than it says.
 */
const MOVE: Operation = { type: "move", from: p("/media/app.log"), to: p("/backup/app.log") };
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
          await write(env.file, "a new log", now);
          let reused = lstatSync(env.file, { bigint: true }).ino === ino;
          for (let tries = 0; tries < TRIES && !reused; tries += 1) {
            rmSync(env.file);
            // Takes the number the last one had, so that the next one gets another.
            writeFileSync(join(env.filler, String(tries)), "");
            await write(env.file, "a new log", now);
            reused = lstatSync(env.file, { bigint: true }).ino === ino;
          }
          if (how === "retry") expect(await job.retry()).toBe("started");
          const outcome = await job.run();
          expect(await filesOf(env)).toEqual({
            "/media/app.log": "file a new log",
            "/backup/app.log": "file OLD LOG",
          });
          expect(outcome).toMatchObject({ status: "succeeded" });
          expect(outcome?.result.warnings).toHaveLength(1);
          if (!reused) skip("This filesystem did not give the number of the deleted file to a new one");
        } finally {
          env.remove();
        }
      },
    );
  }

  it.each(["overwrite", "overwriteIfNewer", "skip"] as const)(
    "takes an untouched source written at once without a warning after every kill (%s)",
    async (policy) => {
      const attempt = async (kill?: { at: number; when: "before" | "after" }) => {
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
