import { describe, expect, it } from "vitest";
import { useTestedCore } from "../harness/core.ts";
import { runCommand } from "../harness/plugins.ts";
import { isRunning } from "../harness/processes.ts";
import { change, getJob, jobIn } from "../harness/requests.ts";

/** The system kills a worker when memory runs out, and its plugin in an endless loop does not hear of it. */
describe("a job whose plugin hears nothing", { timeout: 60_000 }, () => {
  const core = useTestedCore({ plugins: true });
  const hang = async () => {
    const { job } = await runCommand(core(), "task", "tasks.start-tell-and-hang");
    const told = async () => (await getJob(core(), job.id)).progress;
    await expect.poll(async () => (await told()).itemsTotal, { timeout: 15_000 }).toBeGreaterThan(0);
    const { itemsTotal, bytesTotal } = await told();
    if (itemsTotal === undefined || bytesTotal === undefined) throw new Error("no process ids");
    // It loops 100 ms after it told.
    await new Promise((looping) => setTimeout(looping, 300));
    return { id: job.id, sandbox: itemsTotal, worker: bytesTotal };
  };

  it("leaves no plugin behind when its worker is killed, nor when it is cancelled", async () => {
    const killed = await hang();
    const other = await hang();
    expect([killed.sandbox, killed.worker, other.sandbox].map(isRunning)).toEqual([true, true, true]);

    process.kill(killed.worker, "SIGKILL");
    await expect.poll(() => isRunning(killed.sandbox), { timeout: 10_000 }).toBe(false);
    await expect.poll(async () => (await getJob(core(), killed.id)).status).toBe("failed");
    expect([other.sandbox, other.worker].map(isRunning)).toEqual([true, true]);
    expect((await getJob(core(), other.id)).status).toBe("running");

    expect((await change(core(), "POST", `/jobs/${other.id}/cancel`)).status).toBe(200);
    await jobIn(core(), other.id, "cancelled");
    for (const pid of [other.sandbox, other.worker])
      await expect.poll(() => isRunning(pid), { timeout: 10_000 }).toBe(false);
  });
});
