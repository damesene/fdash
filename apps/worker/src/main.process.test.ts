import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { ForkProcessLauncher, processCommandLines } from "@fdash-app/adapters-node";
import {
  type SupervisorToWorker,
  SupervisorToWorkerSchema,
  WORKER_PROTOCOL_VERSION,
  WorkerToSupervisorSchema,
} from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";

const BASE = fileURLToPath(new URL("../../../.test-tmp/", import.meta.url));

const startWorker = () =>
  new ForkProcessLauncher().spawn({
    entry: fileURLToPath(new URL("./main.ts", import.meta.url)),
    runtimeArgs: ["--conditions=@fdash-app/source"],
  });

/** Starts a task whose sandbox runs `entry` instead of a plugin host. */
const pluginTask = (entry: string): SupervisorToWorker =>
  SupervisorToWorkerSchema.parse({
    type: "start",
    protocolVersion: WORKER_PROTOCOL_VERSION,
    heartbeatIntervalMs: 1_000,
    synchronousFileCalls: false,
    job: {
      id: "job-1",
      kind: "pluginTask",
      attempt: 1,
      task: { pluginId: "loops", taskName: "loop", input: {} },
      plugin: { id: "loops", version: "1.0.0", directory: dirname(entry), serverEntry: "server.js" },
      caller: { userId: "owner", displayName: "Owner" },
      network: [],
      roots: [],
      sandbox: { entry, runtimeArgs: [], readPaths: [dirname(entry)] },
      hello: { hostVersion: "test", sdkVersions: ["0.1.0"], capabilities: [] },
    },
  });

/** The real worker entry point in a real process, run from TypeScript source via type stripping. */
describe("worker entry point (real process)", () => {
  it("sends a valid ready message and exits when the supervisor disconnects", async () => {
    const worker = startWorker();
    try {
      const first = await new Promise<unknown>((resolve) => worker.onMessage(resolve));
      expect(WorkerToSupervisorSchema.parse(first)).toEqual({
        type: "ready",
        protocolVersion: WORKER_PROTOCOL_VERSION,
      });
      const exit = new Promise<number | null>((resolve) => worker.onExit((code) => resolve(code)));
      worker.close();
      expect(await exit).toBe(0);
    } finally {
      worker.kill("SIGKILL");
    }
  }, 15_000);

  it("ends the sandbox of a plugin in an endless loop when the supervisor disconnects", async () => {
    await mkdir(BASE, { recursive: true });
    const dir = await mkdtemp(join(BASE, "worker-sandbox-"));
    const entry = join(dir, "sandbox.js");
    await writeFile(entry, "for (;;);");
    const sandbox = async () => (await processCommandLines()).find(({ args }) => args.includes(entry))?.pid;
    const worker = startWorker();
    try {
      await new Promise<unknown>((resolve) => worker.onMessage(resolve));
      worker.send(pluginTask(entry));
      await expect.poll(sandbox, { timeout: 15_000 }).toBeDefined();
      const pid = await sandbox();
      const exited = new Promise<void>((resolve) => worker.onExit(() => resolve()));
      worker.close();
      await exited;
      await expect.poll(sandbox, { timeout: 5_000 }).toBeUndefined();
      expect(pid).toBeGreaterThan(0);
    } finally {
      // The sandbox is in its group.
      worker.kill("SIGKILL");
      const left = await sandbox();
      if (left !== undefined) process.kill(left, "SIGKILL");
      await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  }, 60_000);
});
