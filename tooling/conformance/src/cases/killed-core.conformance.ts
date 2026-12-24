import { describe, expect, it } from "vitest";
import { type TestedCore, useTestedCore } from "../harness/core.ts";
import { runCommand, sendCommand } from "../harness/plugins.ts";
import { isRunning } from "../harness/processes.ts";
import { getJob } from "../harness/requests.ts";

/** What plugin code in an endless loop does when nobody is left who could stop it (it hears nothing itself). */
describe("a core that is killed", { timeout: 60_000 }, () => {
  const core = useTestedCore({ plugins: true });
  /** Of the same installation, so its plugin processes differ from ours only by their data folder. */
  const other = useTestedCore({ plugins: true });
  const hostOf = async (it: TestedCore) => Number((await runCommand(it, "message", "tasks.pid")).text);

  it("leaves no plugin in an endless loop behind: not a job's, nor after its next start a command's", async () => {
    const { job } = await runCommand(core(), "task", "tasks.start-tell-and-hang");
    const told = async () => (await getJob(core(), job.id)).progress.itemsTotal;
    await expect.poll(told, { timeout: 15_000 }).toBeGreaterThan(0);
    const sandbox = await told();
    const host = await hostOf(core());
    const othersHost = await hostOf(other());
    const hanging = sendCommand(core(), "tasks.hang").catch(() => undefined);
    // Answered after the call to the plugin was sent.
    expect((await core().request("/health")).status).toBe(200);
    expect([sandbox, host, othersHost].map(isRunning)).toEqual([true, true, true]);

    await core().kill();
    await hanging;
    await expect.poll(() => isRunning(sandbox), { timeout: 15_000 }).toBe(false);
    await core().startAgain();
    await expect.poll(() => isRunning(host), { timeout: 15_000 }).toBe(false);
    expect(await hostOf(other())).toBe(othersHost);
  });
});
