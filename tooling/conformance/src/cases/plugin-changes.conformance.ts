import { readdir, readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { writeZip } from "@fdash-app/bench/zip-fixture";
import { PluginChangeResponseSchema, StagedPluginSchema } from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import { useTestedCore } from "../harness/core.ts";
import { pluginOf, runCommand, sendCommand } from "../harness/plugins.ts";
import { CSRF, change, refusal } from "../harness/requests.ts";

const SERVER = (says: string) => `export default {
  create: () => ({
    lifecycle: {
      hello: () => ({ apiVersion: "0.6.0", requires: [], uses: [] }),
      activate() {},
      deactivate() {},
    },
    commands: { invoke: () => ({ tag: "showMessage", val: { level: "info", text: "${says}" } }) },
  }),
};
`;

async function writePackage(path: string, version: string): Promise<void> {
  const manifest = {
    ...{ id: "small", name: "Small", version, api: "^0.6.0", entry: { server: "server.js" } },
    contributes: { commands: [{ id: "small.say", title: "Say", placements: ["palette"] }] },
  };
  const files = { "manifest.json": JSON.stringify(manifest), "server.js": SERVER(`version ${version}`) };
  const entries = Object.entries(files).map(([name, text]) => ({
    name,
    read: () => Promise.resolve(Buffer.from(text)),
  }));
  await writeZip(path, entries);
}

/** Installing, replacing and removing a plugin; `plugin-package.conformance.ts` does it with the template. */
describe("a plugin package", { timeout: 60_000 }, () => {
  const core = useTestedCore();

  const upload = (name: string, body: Uint8Array<ArrayBuffer>) =>
    core().request(`/plugins?name=${name}`, {
      method: "POST",
      headers: { ...CSRF, "content-type": "application/octet-stream" },
      body,
    });
  const stage = async (version: string) => {
    const name = `small-${version}.fdplug`;
    const file = join(dirname(core().media), name);
    await writePackage(file, version);
    const response = await upload(name, new Uint8Array(await readFile(file)));
    const text = await response.text();
    expect(response.status, text).toBe(200);
    return StagedPluginSchema.parse(JSON.parse(text));
  };
  const confirm = async (token: string) => {
    const response = await change(core(), "POST", `/plugins/staged/${token}/confirm`);
    expect(response.status).toBe(200);
    return PluginChangeResponseSchema.parse(await response.json());
  };
  const cancel = () => change(core(), "DELETE", "/plugins/small/pending");
  const restart = async () => {
    expect((await change(core(), "POST", "/system/restart", { mode: "now" })).status).toBe(200);
    expect(await core().ended()).toBe(75);
    await core().startAgain();
  };
  const says = async () => (await runCommand(core(), "message", "small.say")).text;

  it("is refused when it is none", async () => {
    await refusal(await upload("small.fdplug", new Uint8Array([1, 2, 3])), 400, "VALIDATION_ERROR");
    const unknown = await change(core(), "POST", `/plugins/staged/${"x".repeat(20)}/confirm`);
    await refusal(unknown, 404, "NOT_FOUND");
  });

  it("is installed by the restart after it was confirmed, unless that is cancelled", async () => {
    const first = await stage("1.0.0");
    expect(first).toMatchObject({ plugin: { id: "small", name: "Small", version: "1.0.0" } });
    expect(first.upgradeFrom).toBeUndefined();
    // Nothing is installed before the owner has seen what it asks for.
    expect(await pluginOf(core(), "small")).toBeUndefined();
    const { effective, plugin } = await confirm(first.token);
    expect([effective, plugin.pending?.kind]).toEqual(["afterRestart", "install"]);
    expect((await cancel()).status).toBe(204);
    await refusal(await cancel(), 404, "NOT_FOUND");
    expect(await pluginOf(core(), "small")).toBeUndefined();

    await confirm((await stage("1.0.0")).token);
    await restart();
    expect(await pluginOf(core(), "small")).toMatchObject({ status: "enabled", version: "1.0.0" });
    expect(await says()).toBe("version 1.0.0");
  });

  it("replaces the version before it at the restart", async () => {
    const { token, upgradeFrom } = await stage("1.1.0");
    expect(upgradeFrom).toBe("1.0.0");
    await confirm(token);
    expect(await says()).toBe("version 1.0.0");
    await restart();
    expect(await says()).toBe("version 1.1.0");
  });

  it("is removed by the next restart, unless that is cancelled", async () => {
    const remove = () => change(core(), "DELETE", "/plugins/small?deleteData=true");
    const removing = await remove();
    expect(removing.status).toBe(200);
    const { effective, plugin } = PluginChangeResponseSchema.parse(await removing.json());
    expect([effective, plugin.pending?.kind]).toEqual(["afterRestart", "remove"]);
    expect((await cancel()).status).toBe(204);
    expect((await pluginOf(core(), "small"))?.pending).toBeUndefined();
    expect((await remove()).status).toBe(200);
    expect(await says()).toBe("version 1.1.0");
    await restart();
    expect(await pluginOf(core(), "small")).toBeUndefined();
    await refusal(await sendCommand(core(), "small.say"), 404, "NOT_FOUND");
    expect(await readdir(join(core().config, "plugins"))).not.toContain("small");
  });
});
