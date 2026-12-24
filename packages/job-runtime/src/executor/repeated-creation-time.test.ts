import { FakeClock, InMemoryRootRegistry, InMemoryVfs, testPath as p } from "@fdash-app/application/testing";
import { type Operation, unwrap } from "@fdash-app/domain";
import { describe, expect, it } from "vitest";
import { KillableJob, killsOf, treeOf } from "../test-support/killed-plan.ts";

/**
 * As `new-item-old-name`, but the new file under the old name got the creation time of the old one
 * together with its number: both were made in one step of the filesystem's clock, or it is FAT on
 * Windows. Nothing tells the two apart, so what differs from the item that was taken is left alone.
 */
const TIME = 1_700_000_000_000;
const MOVE: Operation = { type: "move", from: p("/media/app.log"), to: p("/backup/app.log") };
const WARNING = "Left alone, because it may not be the item the job began to move: /media/app.log";
const POLICIES = ["overwrite", "overwriteIfNewer"] as const;
const BORN = {
  "just before the move": `${TIME + 99_900}000001`,
  "long ago, on FAT": "1600000000010000000",
} as const;
const LONG_AGO = "1600000000012345600";

/** `apart`: the roots are on two disks, so a move copies. */
function setup(born: string, apart = true) {
  const clock = new FakeClock(TIME + 100_000);
  const root = (id: string) =>
    new InMemoryVfs({ rootId: id as never, clock, deviceId: apart ? id : "one", creationTimes: "certain" });
  const [media, backup] = [root("media"), root("backup")];
  media.seedFile("/app.log", "OLD LOG", TIME);
  media.reuseIdentity("/app.log", "1:10", born);
  return { clock, all: [media, backup], media, backup, roots: new InMemoryRootRegistry([media, backup]) };
}

type Env = ReturnType<typeof setup>;

/** A new file under the old name that looks like the old item. */
function writeAnew(env: Env, content: string, born: string, mtimeMs = TIME + 60_000): void {
  env.media.seedFile("/app.log", content, mtimeMs);
  env.media.reuseIdentity("/app.log", "1:10", born);
}

describe.each(["resume", "retry"] as const)("a %s of a move, with items made", (how) => {
  const goOn = async (job: KillableJob) => {
    if (how === "retry") expect(await job.retry()).toBe("started");
    return job.run();
  };

  describe.each(Object.entries(BORN))("%s", (_name, born) => {
    describe.each(POLICIES)("%s", (policy) => {
      const taken = async (env: Env) => {
        const job = new KillableJob(env, [MOVE], { policy });
        await job.run({ at: 3, when: "after" });
        expect(await treeOf(env.all)).toEqual({ "/backup/app.log": "file OLD LOG" });
        return job;
      };

      it.each([
        ["of another size", "a new log", TIME + 60_000],
        ["of the same size", "NEW LOG", TIME + 60_000],
        ["of the same size and time", "NEW LOG", TIME],
      ])("leaves a new file %s alone", async (_what, content, mtimeMs) => {
        const env = setup(born);
        const job = await taken(env);
        writeAnew(env, content, born, mtimeMs);
        expect(await goOn(job)).toMatchObject({ status: "succeeded", result: { warnings: [WARNING] } });
        expect(await treeOf(env.all)).toEqual({
          "/media/app.log": `file ${content}`,
          "/backup/app.log": "file OLD LOG",
        });
      });

      it("leaves a new file alone when the user edited the copy", async () => {
        const env = setup(born);
        const job = await taken(env);
        env.backup.editFile("/app.log", "OLD LOG and a note");
        writeAnew(env, "a new log", born);
        expect(await goOn(job)).toMatchObject({ status: "succeeded", result: { warnings: [WARNING] } });
        expect(await treeOf(env.all)).toEqual({
          "/media/app.log": "file a new log",
          "/backup/app.log": "file OLD LOG and a note",
        });
      });

      it("takes an untouched source when the target did not keep the time of the copy", async () => {
        const env = setup(born);
        const job = new KillableJob(env, [MOVE], { policy });
        await job.run({ at: 3, when: "before" });
        env.backup.editFile("/app.log", "OLD LOG");
        expect(await goOn(job)).toEqual({ status: "succeeded", result: {} });
        expect(await treeOf(env.all)).toEqual({ "/backup/app.log": "file OLD LOG" });
      });

      it("leaves an untouched source alone when the copy has another time and other contents", async () => {
        const env = setup(born);
        const job = new KillableJob(env, [MOVE], { policy });
        await job.run({ at: 3, when: "before" });
        env.backup.editFile("/app.log", "EDITED!");
        expect(await goOn(job)).toMatchObject({ status: "succeeded", result: { warnings: [WARNING] } });
        expect(await treeOf(env.all)).toEqual({
          "/media/app.log": "file OLD LOG",
          "/backup/app.log": "file EDITED!",
        });
      });

      it("removes the emptied folder of a move into one with the same creation time after every kill", async () => {
        const folders = () => {
          const env = setup(born);
          env.media.seedFile("/d/a", "A", TIME);
          env.backup.seedFile("/d/c", "C", TIME);
          env.media.reuseIdentity("/d", "1:20", born);
          env.backup.reuseIdentity("/d", "2:20", born);
          // So that the folder shows that its contents went.
          env.clock.advance(100);
          const move: Operation = { type: "move", from: p("/media/d"), to: p("/backup/d") };
          return { env, job: new KillableJob(env, [move], { policy }) };
        };
        const plain = folders();
        await plain.job.run();
        const moved = await treeOf(plain.env.all);
        expect(moved).toMatchObject({ "/backup/d/a": "file A", "/backup/d/c": "file C" });
        expect(moved).not.toHaveProperty("/media/d");
        for (const kill of killsOf(plain.job.changes)) {
          const { env, job } = folders();
          await job.run(kill);
          const goes = how === "resume" || (await job.retry()) === "started";
          if (goes) expect([kill, await job.run()]).toEqual([kill, { status: "succeeded", result: {} }]);
          expect([kill, await treeOf(env.all)]).toEqual([kill, moved]);
        }
      });

      it("moves the source as it is now when it was rewritten before its copy was recorded", async () => {
        const env = setup(born);
        const job = new KillableJob(env, [MOVE], { policy });
        await job.run({ at: 2, when: "after" });
        env.media.editFile("/app.log", "REWRITTEN", TIME + 60_000);
        expect(await goOn(job)).toEqual({ status: "succeeded", result: {} });
        expect(await treeOf(env.all)).toEqual({ "/backup/app.log": "file REWRITTEN" });
      });

      it("takes an untouched source without a warning after every kill", async () => {
        const plain = new KillableJob(setup(born), [MOVE], { policy });
        await plain.run();
        for (const kill of killsOf(plain.changes)) {
          const env = setup(born);
          const job = new KillableJob(env, [MOVE], { policy });
          await job.run(kill);
          if (how === "retry" && (await job.retry()) !== "started") {
            expect(env.media.exists("/app.log")).toBe(false);
          } else {
            expect([kill, await job.run()]).toEqual([kill, { status: "succeeded", result: {} }]);
          }
          expect([kill, await treeOf(env.all)]).toEqual([kill, { "/backup/app.log": "file OLD LOG" }]);
        }
      });
    });
  });

  it.each(POLICIES)(
    "on FAT: leaves a new file alone after a rename that changed the number (%s)",
    async (policy) => {
      const born = BORN["long ago, on FAT"];
      const env = setup(born, false);
      const job = new KillableJob(env, [MOVE], { policy });
      await job.run({ at: 1, when: "after" });
      expect(await treeOf(env.all)).toEqual({ "/backup/app.log": "file OLD LOG" });
      env.backup.reuseIdentity("/app.log", "1:77");
      writeAnew(env, "a new log", born);
      expect(await goOn(job)).toMatchObject({ status: "succeeded", result: { warnings: [WARNING] } });
      expect(await treeOf(env.all)).toEqual({
        "/media/app.log": "file a new log",
        "/backup/app.log": "file OLD LOG",
      });
    },
  );

  it.each([
    ["skip", { "/media/app.log": "file OLD LOG", "/backup/app.log": "file MY LOG!" }],
    ["overwrite", { "/backup/app.log": "file OLD LOG" }],
  ] as const)(
    "just before the move: lets the policy %s decide about a like file of the user's that was made in the same step of the clock",
    async (policy, left) => {
      const born = BORN["just before the move"];
      const env = setup(born);
      const job = new KillableJob(env, [MOVE], { policy });
      await job.run({ at: 1, when: "after" });
      env.backup.seedFile("/app.log", "MY LOG!", TIME);
      env.backup.reuseIdentity("/app.log", "2:20", born);
      const outcome = await goOn(job);
      expect(outcome).toMatchObject({ status: "succeeded" });
      expect(outcome?.result.warnings).toBeUndefined();
      expect(await treeOf(env.all)).toEqual(left);
    },
  );

  it("long ago, on another filesystem: takes a source that was edited after its copy was made", async () => {
    const env = setup(LONG_AGO);
    const { identity } = unwrap(await env.media.stat(p("/media/app.log")));
    expect(identity).toBe("1:10");
    const job = new KillableJob(env, [MOVE], { policy: "overwrite" });
    await job.run({ at: 3, when: "before" });
    env.media.editFile("/app.log", "EDITED", TIME + 60_000);
    expect(await goOn(job)).toEqual({ status: "succeeded", result: {} });
    expect(await treeOf(env.all)).toEqual({ "/backup/app.log": "file EDITED" });
  });
});
