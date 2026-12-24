import { mkdir, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { startTestedCore } from "../harness/core.ts";
import { at, submitOperations } from "../harness/operations.ts";
import { stopped } from "../harness/requests.ts";

/** Longer than the server waits for a heartbeat. */
const CALL_MS = 7_000;

/**
 * A rename that takes long on a disk that has just answered one: a worker takes it for a call that hangs
 * (ADR-0039), unless the owner's setting says that such calls are no sign of it.
 */
describe.concurrent("a file call that takes longer than a heartbeat may", { timeout: 60_000 }, () => {
  it.each([
    { synchronousFileCalls: true, ends: ["failed", "WORKER_UNRESPONSIVE"] },
    { synchronousFileCalls: false, ends: ["succeeded", undefined] },
  ])(
    "with jobs.synchronousFileCalls $synchronousFileCalls: $ends.0",
    async ({ synchronousFileCalls, ends }) => {
      const core = await startTestedCore({
        plugins: true,
        workerDisk: true,
        settings: { jobs: { heartbeatTimeoutSeconds: 5, synchronousFileCalls } },
      });
      try {
        const target = join(core.media, "out");
        for (const folder of ["first", "second"]) {
          await mkdir(join(core.media, "in", folder), { recursive: true });
          await mkdir(join(target, folder), { recursive: true });
          await writeFile(join(core.media, "in", folder, "a"), "content");
        }
        // The first call on a file that is being written there; those in `first` came before it.
        const dir = join(target, "second", ".fdash-");
        await core.disk.setFaults({ disk: "asleep", dir, needs: "write", wake: String(CALL_MS) });
        const began = performance.now();
        const operations = ["first", "second"].map((folder) => ({
          type: "copy" as const,
          from: at("media", "in", folder, "a"),
          to: at("media", "out", folder, "a"),
        }));
        const job = await stopped(core, (await submitOperations(core, operations)).id);
        expect([job.status, job.error?.code]).toEqual(ends);
        if (job.status === "succeeded") expect(performance.now() - began).toBeGreaterThan(CALL_MS);
        expect(await readdir(join(target, "first"))).toEqual(["a"]);
        expect(await readdir(join(target, "second"))).toEqual(job.status === "succeeded" ? ["a"] : []);
      } finally {
        await core.stop();
      }
    },
  );
});
