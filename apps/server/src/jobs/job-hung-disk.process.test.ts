import { mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { testPath as p } from "@fdash-app/application/testing";
import {
  createPlan,
  createPlanJob,
  type JobId,
  OWNER_IDENTITY,
  type PlanId,
  unwrap,
} from "@fdash-app/domain";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createIsolationCore, type IsolationCore, untilStatus } from "../test-support/isolation-core.ts";
import { createTempDir, type TempDir } from "../test-support/temp-dir.ts";

const FIXTURE = new URL("../../../worker/src/test-support/disk-fixture.ts", import.meta.url).href;

/** A call that never returns holds the worker's only thread (ADR-0039): the supervisor has to notice. */
describe("a job on a disk that hangs", () => {
  let dir: TempDir;
  let isolated: IsolationCore | undefined;
  let media: string;

  beforeEach(() => {
    dir = createTempDir("job-hung-disk");
    media = join(realpathSync.native(dir.path), "media");
    mkdirSync(join(media, "in"), { recursive: true });
    mkdirSync(join(media, "out"));
  });

  afterEach(async () => {
    await isolated?.close();
    isolated = undefined;
    dir.remove();
  });

  it.each(["copy", "move"] as const)(
    "is killed, and a retry finishes the %s when the disk is back",
    async (type) => {
      const names = [...Array.from({ length: 200 }, (_, index) => `f${1000 + index}`), "f1100-hang"].sort();
      for (const name of names) writeFileSync(join(media, "in", name), `content of ${name}`);
      writeFileSync(`${media}.hung`, "");
      const query = new URLSearchParams({ disk: "hung", dir: join(media, "out") });
      // Only the target hangs, so the job gets to the middle of its files.
      query.set("hung", `${media}.hung`);
      isolated = await createIsolationCore(dir.path, {
        // Covers the start of the worker too, like the frozen worker of the isolation suite.
        heartbeatTimeoutMs: 5_000,
        workerArgs: ["--import", `${FIXTURE}?${query.toString()}`],
      });
      const { core } = isolated;
      const plan = createPlan({
        id: "plan-hung" as PlanId,
        title: "Hung",
        origin: { kind: "core" },
        operations: names.map((name) => ({
          type,
          from: p(`/media/in/${name}`),
          to: p(`/media/out/${name}`),
        })),
        conflictPolicy: "ask",
      });
      const job = createPlanJob({
        id: "job-hung" as JobId,
        ownerId: OWNER_IDENTITY.id,
        plan,
        now: Date.now(),
      });
      unwrap(await core.coordinator.submit(job));
      const failed = await untilStatus(core, job.id, ["failed", "succeeded", "waitingInput"], 30_000);
      expect(failed.job.error?.code).toBe("WORKER_UNRESPONSIVE");
      const before = readdirSync(join(media, "out"));
      expect(before.length).toBeGreaterThan(0);
      expect(before.length).toBeLessThan(names.length);
      expect(before.filter((name) => name.startsWith(".fdash-"))).toEqual([]);

      rmSync(`${media}.hung`);
      const retried = unwrap(await core.useCases.retryJob.execute(OWNER_IDENTITY, job.id));
      const ended = await untilStatus(core, retried.job.id, ["succeeded", "failed", "waitingInput"], 30_000);
      expect(ended.job.error).toBeUndefined();
      expect(ended.job.status).toBe("succeeded");
      expect(readdirSync(join(media, "out")).sort()).toEqual(names);
      expect(readFileSync(join(media, "out", "f1100-hang"), "utf8")).toBe("content of f1100-hang");
      expect(readdirSync(join(media, "in"))).toHaveLength(type === "move" ? 0 : names.length);
    },
    90_000,
  );
});
