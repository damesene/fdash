import { mkdirSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { testPath as p } from "@fdash-app/application/testing";
import {
  createPlan,
  createPlanJob,
  type JobId,
  type Operation,
  OWNER_IDENTITY,
  type PlanId,
  unwrap,
} from "@fdash-app/domain";
import { describe, expect, it } from "vitest";
import { createIsolationCore, untilStatus } from "../test-support/isolation-core.ts";
import { createTempDir } from "../test-support/temp-dir.ts";

const FIXTURE = new URL("../../../worker/src/test-support/disk-fixture.ts", import.meta.url).href;
/** Covers the start of the worker too, like the hung disk. */
const HEARTBEAT_TIMEOUT_MS = 5_000;
const WAKE_MS = 7_000;
const FILES = 200;

const copy: Operation = { type: "copy", from: p("/media/in"), to: p("/other/out") };
const move: Operation = { type: "move", from: p("/media/in"), to: p("/other/out") };
const remove: Operation = { type: "delete", path: p("/media/in") };

/**
 * A disk that needs longer to wake up than the supervisor waits for a heartbeat (ADR-0039). What the
 * system still has in its cache is answered at once, so any kind of call can be the one that wakes it.
 */
describe.concurrent("a job on a disk that sleeps", () => {
  // A copy changes nothing on the disk of its source, so it is the disk of the target that sleeps.
  it.each([
    { type: "copy", operation: copy, needs: "metadata" },
    { type: "copy", operation: copy, needs: "read" },
    { type: "copy", operation: copy, needs: "write" },
    { type: "move", operation: move, needs: "metadata" },
    { type: "move", operation: move, needs: "read" },
    { type: "move", operation: move, needs: "write" },
    { type: "delete", operation: remove, needs: "metadata" },
    { type: "delete", operation: remove, needs: "write" },
  ])(
    "waits for it and goes on: $type, woken by $needs",
    async ({ operation, needs }) => {
      const dir = createTempDir("job-sleeping-disk");
      const media = join(realpathSync.native(dir.path), "media");
      mkdirSync(join(media, "in"), { recursive: true });
      const other = join(realpathSync.native(dir.path), "other");
      mkdirSync(other);
      for (let index = 0; index < FILES; index += 1) writeFileSync(join(media, "in", `f${index}`), "content");
      // The folder itself is still in memory, only what it holds is not.
      const root = operation.type === "copy" && needs === "write" ? other : media;
      const cold = needs === "metadata" ? join(media, "in", "f") : root;
      const query = new URLSearchParams({
        disk: "asleep",
        dir: cold,
        needs,
        wake: String(WAKE_MS),
        apart: other,
      });
      const { core, close } = await createIsolationCore(dir.path, {
        extraRoots: ["other"],
        heartbeatTimeoutMs: HEARTBEAT_TIMEOUT_MS,
        workerArgs: ["--import", `${FIXTURE}?${query}`],
      });
      try {
        const job = createPlanJob({
          id: "job-asleep" as JobId,
          ownerId: OWNER_IDENTITY.id,
          plan: createPlan({
            id: "plan-asleep" as PlanId,
            title: "Asleep",
            origin: { kind: "core" },
            operations: [operation],
            conflictPolicy: "ask",
          }),
          now: Date.now(),
        });
        const began = Date.now();
        unwrap(await core.coordinator.submit(job));
        const ended = await untilStatus(core, job.id, ["succeeded", "failed", "waitingInput"], 40_000);
        expect(ended.job.error).toBeUndefined();
        expect(ended.job.status).toBe("succeeded");
        // It did meet the sleeping disk.
        expect(Date.now() - began).toBeGreaterThan(WAKE_MS);
        if (operation.type !== "delete") expect(readdirSync(join(other, "out"))).toHaveLength(FILES);
        expect(readdirSync(media).includes("in")).toBe(operation.type === "copy");
      } finally {
        await close();
        dir.remove();
      }
    },
    60_000,
  );
});
