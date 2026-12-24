import {
  FakeClock,
  InMemoryRootRegistry,
  InMemoryVfs,
  type InMemoryVfsOptions,
  testPath as p,
} from "@fdash-app/application/testing";
import { type Operation, unwrap } from "@fdash-app/domain";
import { describe, expect, it } from "vitest";
import { KillableJob, killsOf, treeOf } from "../test-support/killed-plan.ts";

/**
 * A move between two disks took its source and was killed before it said so; then an app writes a new
 * file under the old name (a log begun anew), and the filesystem gives it the number of the old one.
 * It must not go over the only copy. An untouched source must still go, without a word.
 */
const TIME = 1_700_000_000_000;
const MOVE: Operation = { type: "move", from: p("/media/app.log"), to: p("/backup/app.log") };

function setup(creationTimes: NonNullable<InMemoryVfsOptions["creationTimes"]>, grown: boolean) {
  const clock = new FakeClock(TIME + 100_000);
  const root = (id: string) => new InMemoryVfs({ rootId: id as never, clock, deviceId: id, creationTimes });
  const [media, backup] = [root("media"), root("backup")];
  media.seedFile("/app.log", "OLD LOG", TIME);
  if (grown) media.editFile("/app.log", "OLD LOG", TIME);
  return { clock, all: [media, backup], media, backup, roots: new InMemoryRootRegistry([media, backup]) };
}

const TIMES = ["certain", "untilChanged", "none"] as const;
const WRITTEN = [
  { old: "at once", now: "at once" },
  { old: "at once", now: "in steps" },
  { old: "in steps", now: "at once" },
  { old: "in steps", now: "in steps" },
] as const;

describe.each(["resume", "retry"] as const)("a %s of a move whose source is gone", (how) => {
  describe.each(TIMES)("on disks with creation times: %s", (times) => {
    for (const policy of ["overwrite", "overwriteIfNewer"] as const) {
      it.each(WRITTEN)(
        `leaves a new file alone (${policy}, old one written $old, new one $now)`,
        async (w) => {
          const env = setup(times, w.old === "in steps");
          const { identity } = unwrap(await env.media.stat(p("/media/app.log")));
          const job = new KillableJob(env, [MOVE], { policy });
          await job.run({ at: 3, when: "after" });
          expect(await treeOf(env.all)).toEqual({ "/backup/app.log": "file OLD LOG" });
          env.media.seedFile("/app.log", "new log", TIME + 60_000);
          if (w.now === "in steps") env.media.editFile("/app.log", "new log", TIME + 60_000);
          env.media.reuseIdentity("/app.log", identity ?? "");
          if (how === "retry") expect(await job.retry()).toBe("started");
          const warning =
            "Left alone, because it is a new item under the name of one already taken: /media/app.log";
          expect(await job.run()).toMatchObject({ status: "succeeded", result: { warnings: [warning] } });
          expect(await treeOf(env.all)).toEqual({
            "/media/app.log": "file new log",
            "/backup/app.log": "file OLD LOG",
          });
        },
      );
    }

    it.each(["overwrite", "overwriteIfNewer", "skip"] as const)(
      "takes an untouched source without a warning after every kill (%s)",
      async (policy) => {
        for (const grown of [false, true]) {
          const plain = new KillableJob(setup(times, grown), [MOVE], { policy });
          await plain.run();
          for (const kill of killsOf(plain.changes)) {
            const env = setup(times, grown);
            const job = new KillableJob(env, [MOVE], { policy });
            await job.run(kill);
            if (how === "retry" && (await job.retry()) !== "started") {
              expect(env.media.exists("/app.log")).toBe(false);
            } else {
              expect([kill, await job.run()]).toEqual([kill, { status: "succeeded", result: {} }]);
            }
            expect([kill, await treeOf(env.all)]).toEqual([kill, { "/backup/app.log": "file OLD LOG" }]);
          }
        }
      },
    );
  });
});
