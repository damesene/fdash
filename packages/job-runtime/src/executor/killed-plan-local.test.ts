import { mkdirSync, utimesSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { ASYNC_FS, type FsCalls, synchronousFsFor } from "@fdash-app/adapters-node";
import { unwrap } from "@fdash-app/domain";
import { describe, expect, it } from "vitest";
import { filesOf, KillableJob, killsOf } from "../test-support/killed-plan.ts";
import { KILL_CASES, KILL_FILES } from "../test-support/killed-plan-cases.ts";
import { expectRetried } from "../test-support/killed-plan-retry.ts";
import { localRoots, withoutDiskSync } from "../test-support/local-plan.ts";

/** The kill matrix of `killed-plan` on real folders, with both ways to call the filesystem. */
const MODES = [
  { calls: "asynchronous", fsFor: () => () => ASYNC_FS },
  { calls: "synchronous", fsFor: () => synchronousFsFor(() => undefined) },
] as const;

function setup(callsFor: () => (rootId: string) => FsCalls) {
  const calls = callsFor();
  const local = localRoots("killed-plan", { apart: true, fsFor: (id) => withoutDiskSync(calls(id)) });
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
  return {
    clock: { now: () => Date.now() },
    all,
    roots: local.roots,
    tree: () => local.tree(),
    remove: () => local.remove(),
  };
}

/**
 * Kills per test, each with two jobs on a real disk. A job takes longer the more it changes, so the
 * largest plans get the fewest: every test is about as long, far below its limit also on a busy machine.
 */
const killsPerTest = (changes: number) => Math.max(2, Math.min(6, Math.floor(48 / changes)));

describe.each(MODES)("a job on real folders whose worker is killed ($calls calls)", async ({ fsFor }) => {
  for (const killed of KILL_CASES) {
    const { name, operations, caseSensitive: _, ...options } = killed;
    // The undisturbed run says which changes there are to be killed at.
    const plain = setup(fsFor);
    const whole = new KillableJob(plain, [...operations], options);
    const undisturbed = await whole.run();
    const expected = await filesOf(plain);
    plain.remove();
    const kills = killsOf(whole.changes);

    describe(name, () => {
      it("succeeds undisturbed", () => {
        expect(undisturbed).toMatchObject({ status: "succeeded" });
        expect(kills.length).toBeGreaterThan(0);
      });

      const size = killsPerTest(whole.changes);
      for (let first = 0; first < kills.length; first += size) {
        const group = kills.slice(first, first + size);
        const numbers = `${first + 1} to ${first + group.length} of ${kills.length}`;
        it(`ends the same after a resume, and loses nothing in a retry: kills ${numbers}`, async () => {
          for (const kill of group) {
            const env = setup(fsFor);
            const job = new KillableJob(env, [...operations], options);
            await job.run(kill);
            const outcome = await job.run();
            expect([kill, outcome?.status, outcome]).toMatchObject([kill, "succeeded", {}]);
            expect([kill, await filesOf(env)]).toEqual([kill, expected]);
            env.remove();
            const retried = setup(fsFor);
            await expectRetried(retried, killed, expected, kill);
            retried.remove();
          }
        }, 10_000);
      }
    });
  }
});
