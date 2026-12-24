import { RestartStateSchema } from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import { useTestedCore } from "../harness/core.ts";
import { EventClient } from "../harness/events.ts";
import { change } from "../harness/requests.ts";

/** Tells the supervisor to start the core again (brief 8.4). */
const RESTART_EXIT_CODE = 75;

describe("a restart", () => {
  const core = useTestedCore();

  it("is announced to the clients and ends the core with the code for its supervisor", async () => {
    const idle = RestartStateSchema.parse(await (await core().request("/system/restart")).json());
    expect(idle).toMatchObject({ status: "idle", runningJobs: 0 });
    const client = await EventClient.welcomed(core());
    const asked = await change(core(), "POST", "/system/restart", { mode: "now" });
    expect(asked.status).toBe(200);
    const { payload } = await client.next("system.restart");
    expect(payload.state.status).toBe("restarting");
    await client.closed();
    expect(await core().ended()).toBe(RESTART_EXIT_CODE);
  });
});
