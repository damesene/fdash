import { mkdirSync, utimesSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { synchronousFsFor } from "@fdash-app/adapters-node";
import { unwrap } from "@fdash-app/domain";
import { describe, expect, it } from "vitest";
import { KillableJob, killsOf, treeOf } from "../test-support/killed-plan.ts";
import { KILL_CASES, KILL_FILES } from "../test-support/killed-plan-cases.ts";
import { expectRetried } from "../test-support/killed-plan-retry.ts";
import { localRoots } from "../test-support/local-plan.ts";

/** The kill matrix of `killed-plan` on real folders, with both ways to call the filesystem. */
const MODES = [
  { calls: "asynchronous", fsFor: undefined },
  { calls: "synchronous", fsFor: synchronousFsFor },
] as const;

function setup(fsFor: typeof synchronousFsFor | undefined) {
  const local = localRoots("killed-plan", {
    apart: true,
    ...(fsFor === undefined ? {} : { fsFor: fsFor(() => undefined) }),
  });
  for (const id of ["media", "backup"] as const) {
    for (const { path, content, mtimeMs } of KILL_FILES[id].files) {
      const file = join(local.path, id, path);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, content);
      // As text: Node takes a negative number for the current time.
      utimesSync(file, String(mtimeMs / 1000), String(mtimeMs / 1000));
    }
    for (const path of KILL_FILES[id].folders) mkdirSync(join(local.path, id, path));
  }
  const all = local.roots.list().map((root) => unwrap(local.roots.provider(root.path.rootId)));
  return { clock: { now: () => Date.now() }, all, roots: local.roots, remove: () => local.remove() };
}

describe.each(MODES)("a job on real folders whose worker is killed ($calls calls)", ({ fsFor }) => {
  for (const killed of KILL_CASES) {
    const { name, operations, caseSensitive: _, retryKeeps: _kept, ...options } = killed;
    it(`ends the same after a resume, and loses nothing in a retry: ${name}`, async () => {
      const plain = setup(fsFor);
      const whole = new KillableJob(plain, [...operations], options);
      expect(await whole.run()).toMatchObject({ status: "succeeded" });
      const expected = await treeOf(plain.all);
      plain.remove();
      for (const kill of killsOf(whole.changes)) {
        const env = setup(fsFor);
        const job = new KillableJob(env, [...operations], options);
        await job.run(kill);
        const outcome = await job.run();
        expect([kill, outcome?.status, outcome]).toMatchObject([kill, "succeeded", {}]);
        expect([kill, await treeOf(env.all)]).toEqual([kill, expected]);
        env.remove();
        const retried = setup(fsFor);
        await expectRetried(retried, killed, expected, kill);
        retried.remove();
      }
      // Hundreds of jobs on a real disk, each with its own folders and requests to write them.
    }, 60_000);
  }
});
