import { mkdir, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { RestartStateSchema } from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import { useTestedCore } from "../harness/core.ts";
import { EventClient } from "../harness/events.ts";
import { change, getJob, inMedia, jobIn, makePlan, submit } from "../harness/requests.ts";

/** Tells the supervisor to start the core again (brief 8.4). */
const RESTART_EXIT_CODE = 75;

describe("a restart", () => {
  const core = useTestedCore();
  const restartNow = async () => {
    const asked = await change(core(), "POST", "/system/restart", { mode: "now" });
    expect(asked.status).toBe(200);
  };

  it("waits for the jobs that run when it is asked to, and can be cancelled until then", async () => {
    for (const [folder, content] of [
      ["new", "new"],
      ["old", "old"],
    ] as const) {
      await mkdir(join(core().media, folder));
      await writeFile(join(core().media, folder, "a.txt"), content);
    }
    const sources = [inMedia("new", "a.txt")];
    const copy = { kind: "copy", sources, targetDir: inMedia("old"), conflictPolicy: "ask" };
    const { id } = await submit(core(), (await makePlan(core(), "transfer", copy)).id);
    await jobIn(core(), id, "waitingInput");
    const client = await EventClient.welcomed(core());
    const ask = async (method: string, body?: unknown) => {
      const response = await change(core(), method, "/system/restart", body);
      expect(response.status).toBe(200);
      return RestartStateSchema.parse(await response.json());
    };
    expect(await ask("POST", { mode: "afterJobs" })).toMatchObject({ status: "scheduled", runningJobs: 1 });
    await client.next("system.restart", ({ payload }) => payload.state.status === "scheduled");
    expect(await ask("DELETE")).toMatchObject({ status: "idle" });
    await client.next("system.restart", ({ payload }) => payload.state.status === "idle");
    client.close();
    expect((await change(core(), "POST", `/jobs/${id}/cancel`)).status).toBe(200);
    await jobIn(core(), id, "cancelled");
    // The last job is gone, and the core still runs.
    const state = RestartStateSchema.parse(await (await core().request("/system/restart")).json());
    expect(state).toMatchObject({ status: "idle", runningJobs: 0 });
  });

  it("is announced to the clients and ends the core with the code for its supervisor", async () => {
    const idle = RestartStateSchema.parse(await (await core().request("/system/restart")).json());
    expect(idle).toMatchObject({ status: "idle", runningJobs: 0 });
    const client = await EventClient.welcomed(core());
    await restartNow();
    const { payload } = await client.next("system.restart");
    expect(payload.state.status).toBe("restarting");
    await client.closed();
    expect(await core().ended()).toBe(RESTART_EXIT_CODE);
  });

  it("stops a running job, which keeps all it did and can go on afterwards", async () => {
    await core().startAgain();
    const files = 3000;
    const moved = async () => (await readdir(join(core().media, "out"))).length;
    for (const folder of ["in", "out"]) await mkdir(join(core().media, folder));
    const names = Array.from({ length: files }, (_, index) => `${index}`);
    await Promise.all(names.map((name) => writeFile(join(core().media, "in", name), "x")));
    const sources = names.map((name) => inMedia("in", name));
    const transfer = { kind: "move", sources, targetDir: inMedia("out"), conflictPolicy: "ask" };
    const { id } = await submit(core(), (await makePlan(core(), "transfer", transfer)).id);
    await expect.poll(moved, { interval: 5, timeout: 20_000 }).toBeGreaterThan(200);
    await restartNow();
    expect(await core().ended()).toBe(RESTART_EXIT_CODE);

    const done = await moved();
    expect(done).toBeLessThan(files);
    await core().startAgain();
    const stopped = await getJob(core(), id);
    expect(stopped.status).toBe("interrupted");
    // What was reported last; the steps themselves say more, and the job goes on after them.
    expect(stopped.progress.itemsDone).toBeLessThanOrEqual(done);
    expect((await change(core(), "POST", `/jobs/${id}/resume`)).status).toBe(200);
    await jobIn(core(), id, "succeeded");
    expect(await moved()).toBe(files);
  }, 60_000);
});
