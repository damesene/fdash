import { ListPluginsResponseSchema } from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import { type TestedCore, useTestedCore } from "../harness/core.ts";
import { runCommand, sendCommand } from "../harness/plugins.ts";
import { inMedia, refusal } from "../harness/requests.ts";

const answerOf = async (core: TestedCore, name: string) =>
  (await runCommand(core, "message", `tasks.${name}`)).text;

async function statusOf(core: TestedCore, id: string) {
  const response = await core.request("/plugins");
  const { plugins } = ListPluginsResponseSchema.parse(await response.json());
  return plugins.find((plugin) => plugin.id === id)?.status;
}

describe("a plugin's process", { timeout: 60_000 }, () => {
  const core = useTestedCore({ plugins: true, settings: { plugins: { callTimeoutSeconds: 2 } } });

  it("answers the commands the plugin declares", async () => {
    const echo = await runCommand(core(), "message", "tasks.echo", [inMedia("a"), inMedia("b")]);
    expect(echo).toEqual({ type: "message", level: "info", text: "selected 2" });
    await refusal(await sendCommand(core(), "tasks.unknown"), 404, "NOT_FOUND");
    await refusal(await sendCommand(core(), "missing.echo"), 404, "NOT_FOUND");
  });

  it.each([
    ["crash", "crashed"],
    ["hang", "timeout"],
  ])("is started again after a %s", async (failure, reason) => {
    const before = await answerOf(core(), "pid");
    const { details } = await refusal(await sendCommand(core(), `tasks.${failure}`), 502, "PLUGIN_ERROR");
    expect(details).toMatchObject({ reason });
    expect((await core().request("/health")).status).toBe(200);
    // It may wait a moment before it starts again.
    await expect
      .poll(async () => (await sendCommand(core(), "tasks.pid")).status, { timeout: 15_000 })
      .toBe(200);
    expect(await answerOf(core(), "pid")).not.toBe(before);
    expect(await statusOf(core(), "tasks")).toBe("enabled");
  });
});

describe("a plugin's process with a memory limit", { timeout: 60_000 }, () => {
  /** Above what the process needs itself, below what it holds after `grow`. */
  const core = useTestedCore({ plugins: true, settings: { plugins: { recycleAboveMegabytes: 192 } } });

  it("is started afresh after the call that took it above the limit", async () => {
    const first = await answerOf(core(), "pid");
    expect(await answerOf(core(), "pid")).toBe(first);
    expect(await answerOf(core(), "grow")).toBe("kept 256 MB");
    await expect.poll(() => answerOf(core(), "pid"), { timeout: 15_000 }).not.toBe(first);
    expect(await statusOf(core(), "tasks")).toBe("enabled");
  });
});
