import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { RestartStateSchema, StagedPluginSchema } from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import { useTestedCore } from "../harness/core.ts";
import { smallPackage } from "../harness/plugin-repository.ts";
import { pluginOf, runCommand, sendCommand } from "../harness/plugins.ts";
import { CSRF, change, refusal } from "../harness/requests.ts";

const MOVING = JSON.stringify({ version: "1.0.0", upgrade: false });
const SOURCE = JSON.stringify({ keepData: false });

/** The files that a start leaves when it stops after the package moved into its place are written by the cases. */
describe("a plugin whose last change is not finished", { timeout: 60_000 }, () => {
  const core = useTestedCore();

  const upload = async (version: string) => {
    const body = await smallPackage(join(core().config, "..", "packages"), { id: "small", version });
    const headers = { ...CSRF, "content-type": "application/octet-stream" };
    return core().request("/plugins?name=small.fdplug", { method: "POST", headers, body });
  };
  const stage = async (version: string) => {
    const response = await upload(version);
    const text = await response.text();
    expect(response.status, text).toBe(200);
    return StagedPluginSchema.parse(JSON.parse(text)).token;
  };
  const confirm = (token: string) => change(core(), "POST", `/plugins/staged/${token}/confirm`);
  const remove = () => change(core(), "DELETE", "/plugins/small");
  const leave = async (moving: string, source: string) => {
    const folder = join(core().config, "plugins/.pending/small");
    await mkdir(folder, { recursive: true });
    await writeFile(join(folder, "source.json"), source);
    await writeFile(join(folder, "moving.json"), moving);
  };
  const restart = async (whileEnded = () => Promise.resolve()) => {
    expect((await change(core(), "POST", "/system/restart", { mode: "now" })).status).toBe(200);
    expect(await core().ended()).toBe(75);
    await whileEnded();
    await core().startAgain();
  };
  const offersRestart = async () => {
    const response = await core().request("/system/restart");
    expect(response.status).toBe(200);
    return RestartStateSchema.parse(await response.json()).pendingChanges;
  };
  const expectHeld = async () => {
    const plugin = await pluginOf(core(), "small");
    expect(plugin).toMatchObject({ status: "failed", version: "1.0.0" });
    expect(plugin?.reason).toContain("could not be finished");
    await refusal(await sendCommand(core(), "small.say"), 502, "PLUGIN_ERROR");
    expect(await offersRestart()).toBe(true);
  };
  const expectRestartFirst = async (response: Response) => {
    const { details } = await refusal(response, 409, "CONFLICT");
    expect(details).toEqual({ pluginId: "small", reason: "restartFirst" });
  };
  const says = async () => (await runCommand(core(), "message", "small.say")).text;

  it.each([
    ["moving.json", "{", SOURCE],
    ["source.json", MOVING, "[]"],
  ])("does not run and can only be removed while %s cannot be read", async (_file, moving, source) => {
    expect((await confirm(await stage("1.0.0"))).status).toBe(200);
    await restart();
    expect(await says()).toBe("small 1.0.0");

    await restart(() => leave(moving, source));
    await expectHeld();
    await expectRestartFirst(await upload("2.0.0"));
    // A removal that is cancelled does not let it run.
    expect((await remove()).status).toBe(200);
    expect((await change(core(), "DELETE", "/plugins/small/pending")).status).toBe(204);
    await restart();
    await expectHeld();
    expect((await remove()).status).toBe(200);
    await restart();
    expect(await pluginOf(core(), "small")).toBeUndefined();
    expect(await offersRestart()).toBe(false);
  });

  it("takes no other change until a start has finished it", async () => {
    expect((await confirm(await stage("1.0.0"))).status).toBe(200);
    await restart();
    const token = await stage("2.0.0");
    await leave(MOVING, SOURCE);
    await expectRestartFirst(await upload("2.0.0"));
    await expectRestartFirst(await confirm(token));
    await expectRestartFirst(await remove());

    await restart();
    expect(await says()).toBe("small 1.0.0");
    expect(await offersRestart()).toBe(false);
    expect((await confirm(await stage("2.0.0"))).status).toBe(200);
    await restart();
    expect(await says()).toBe("small 2.0.0");
  });
});
