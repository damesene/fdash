import { FakeClock, InMemoryRootRegistry, InMemoryVfs, testPath } from "@fdash-app/application/testing";
import { describe, expect, it } from "vitest";
import { KillableJob, killsOf, treeOf } from "../test-support/killed-plan.ts";
import { KILL_CASES, KILL_FILES } from "../test-support/killed-plan-cases.ts";
import { expectRetried } from "../test-support/killed-plan-retry.ts";

/**
 * Workers killed around every single change they make: the resumed job must end as if it had never
 * stopped, with the same files under the same names. `killed-plan-local` does it on real folders.
 */
function setup(caseSensitive = true) {
  const clock = new FakeClock(100_000);
  const capabilities = { supportsSymlinks: true, caseSensitive };
  const root = (id: "media" | "backup") => {
    const vfs = new InMemoryVfs({ rootId: id as never, clock, capabilities });
    for (const { path, content, mtimeMs } of KILL_FILES[id].files) vfs.seedFile(path, content, mtimeMs);
    for (const path of KILL_FILES[id].folders) vfs.seedDir(path);
    return vfs;
  };
  const all = [root("media"), root("backup")];
  return { clock, all, roots: new InMemoryRootRegistry(all) };
}

describe("a job whose worker is killed at any point", () => {
  for (const killed of KILL_CASES) {
    const { name, operations, caseSensitive, ...options } = killed;
    const setupAll = () => setup(caseSensitive);

    it(`ends the same after a retry: ${name}`, async () => {
      const plain = setupAll();
      const whole = new KillableJob(plain, operations, options);
      await whole.run();
      const expected = await treeOf(plain.all);
      let retried = 0;
      for (const kill of killsOf(whole.changes)) {
        for (const again of [undefined, { at: 1, when: "after" }, { at: 3, when: "after" }] as const) {
          if (await expectRetried(setupAll(), killed, expected, kill, again)) retried += 1;
        }
      }
      expect(retried).toBeGreaterThan(0);
    });

    it(`ends the same after a resume: ${name}`, async () => {
      const plain = setup(caseSensitive);
      const whole = new KillableJob(plain, operations, options);
      expect(await whole.run()).toMatchObject({ status: "succeeded" });
      const expected = await treeOf(plain.all);

      for (const first of killsOf(whole.changes)) {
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

  it.each([
    ["source", "/one", "media"],
    ["copy", "/one", "backup"],
  ] as const)(
    "asks again and keeps both files when the %s was changed before a retry",
    async (_, path, id) => {
      const env = setup();
      const job = new KillableJob(
        env,
        [{ type: "move", from: testPath("/media/one"), to: testPath("/backup/one") }],
        { answer: "skip" },
      );
      // The third change removes the source; the copy was written and renamed into place.
      await job.run({ at: 3, when: "before" });
      expect(await treeOf(env.all)).toMatchObject({
        "/media/one": "file FIRST",
        "/backup/one": "file FIRST",
      });
      const [media, backup] = env.all;
      (id === "media" ? media : backup)?.editFile(path, "newer", 70_000);
      expect(await job.retry()).toBe("started");
      expect(await job.run()).toMatchObject({ status: "succeeded", result: { itemsSkipped: 1 } });
      const other = id === "media" ? "/backup/one" : "/media/one";
      expect(await treeOf(env.all)).toMatchObject({ [`/${id}/one`]: "file newer", [other]: "file FIRST" });
    },
  );
});
