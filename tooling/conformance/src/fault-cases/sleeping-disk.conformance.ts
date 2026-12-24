import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { startTestedCore } from "../harness/core.ts";
import { expectFiles, makeFiles } from "../harness/numbered-files.ts";
import { at, submitOperations, type TestOperation } from "../harness/operations.ts";
import { stopped, succeeded } from "../harness/requests.ts";

const FILES = 200;
/** Longer than the server waits for a heartbeat. */
const WAKE_MS = 7_000;
const HEARTBEAT_TIMEOUT_SECONDS = 5;

const transfer = (type: "copy" | "move"): TestOperation => ({
  type,
  from: at("media", "in"),
  to: at("other", "out"),
});
const copy = transfer("copy");
const move = transfer("move");
const remove: TestOperation = { type: "delete", path: at("media", "in") };

/**
 * A disk that needs longer to wake up than the server waits for a heartbeat (ADR-0039). What the system
 * still has in its memory is answered at once, so any kind of call can be the one that wakes it.
 */
describe.concurrent("a job on a disk that sleeps", { timeout: 60_000 }, () => {
  it.each([
    { operation: copy, needs: "metadata" },
    { operation: copy, needs: "read" },
    { operation: copy, needs: "write" },
    { operation: move, needs: "metadata" },
    { operation: move, needs: "read" },
    { operation: move, needs: "write" },
    { operation: remove, needs: "metadata" },
    { operation: remove, needs: "write" },
  ])("waits for it and goes on: $operation.type, woken by $needs", async ({ operation, needs }) => {
    const core = await startTestedCore({
      plugins: true,
      workerDisk: true,
      roots: [{ id: "media" }, { id: "other" }],
      settings: { jobs: { heartbeatTimeoutSeconds: HEARTBEAT_TIMEOUT_SECONDS } },
    });
    try {
      const [source, other] = [join(core.media, "in"), core.root("other")];
      await makeFiles(source, FILES);
      // A copy writes nothing on the disk of its source, so there it is the disk of the target that sleeps.
      const disk = operation.type === "copy" && needs === "write" ? other : core.media;
      // The folder itself is still in memory, only what it holds is not.
      const dir = needs === "metadata" ? join(source, "f") : disk;
      await core.disk.setFaults({ disk: "asleep", dir, needs, wake: String(WAKE_MS), apart: other });
      // Not the times of the job: the clock of the system may be set meanwhile.
      const began = performance.now();
      const { id } = await submitOperations(core, [operation]);
      succeeded(await stopped(core, id));
      // It did meet the sleeping disk.
      expect(performance.now() - began).toBeGreaterThan(WAKE_MS);
      if (operation.type !== "delete") await expectFiles(join(other, "out"), FILES);
      expect(existsSync(source)).toBe(operation.type === "copy");
    } finally {
      await core.stop();
    }
  });
});
