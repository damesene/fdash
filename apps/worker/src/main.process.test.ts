import { fileURLToPath } from "node:url";
import { ForkProcessLauncher } from "@fdash-app/adapters-node";
import { WORKER_PROTOCOL_VERSION, WorkerToSupervisorSchema } from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";

/** The real worker entry point in a real process, run from TypeScript source via type stripping. */
describe("worker entry point (real process)", () => {
  it("sends a valid ready message and exits when the supervisor disconnects", async () => {
    const worker = new ForkProcessLauncher().spawn({
      entry: fileURLToPath(new URL("./main.ts", import.meta.url)),
      runtimeArgs: ["--conditions=@fdash-app/source"],
    });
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
});
