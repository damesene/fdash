import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  ListPluginSettingsResponseSchema,
  PluginSettingsResponseSchema,
  revisionTag,
} from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import { type CoreFolders, useTestedCore } from "../harness/core.ts";
import { EventClient } from "../harness/events.ts";
import { change } from "../harness/requests.ts";

const SERVER = `export default {
  create: () => ({
    lifecycle: {
      hello: () => ({ apiVersion: "0.6.1", requires: [], uses: [] }),
      activate() {},
      deactivate() {},
    },
  }),
};
`;

/** A plugin with a text that has a default, a number without one and a secret. */
async function addNamer({ plugins }: CoreFolders): Promise<void> {
  await mkdir(join(plugins, "namer"), { recursive: true });
  const properties = {
    template: { type: "string", default: "{title}" },
    size: { type: "integer", minimum: 1, maximum: 9 },
    key: { type: "string", secret: true },
  };
  const manifest = {
    ...{ id: "namer", name: "Namer", version: "1.0.0", api: "^0.6.1", entry: { server: "server.js" } },
    contributes: { settings: { type: "object", properties } },
  };
  await writeFile(join(plugins, "namer/manifest.json"), JSON.stringify(manifest));
  await writeFile(join(plugins, "namer/server.js"), SERVER);
}

describe("the settings of plugins", () => {
  const core = useTestedCore({ plugins: true, prepare: addNamer });
  const read = async () => {
    const response = await core().request("/plugins/namer/settings");
    return PluginSettingsResponseSchema.parse(await response.json());
  };
  const all = async () => {
    const response = await core().request("/plugins/settings");
    expect(response.status).toBe(200);
    return ListPluginSettingsResponseSchema.parse(await response.json()).items;
  };

  it("are listed at once, and a change is announced", async () => {
    const before = await read();
    expect(before).toMatchObject({ sets: { phone: {} }, secrets: { key: false } });
    expect(await all()).toContainEqual({ pluginId: "namer", settings: before });
    expect((await all()).map(({ pluginId }) => pluginId)).toEqual(["movies", "namer"]);
    const client = await EventClient.welcomed(core());
    const based = { "if-match": revisionTag(before.revision) };
    const changed = await change(
      core(),
      "PATCH",
      "/plugins/namer/settings",
      { values: { key: "k", size: 3 } },
      based,
    );
    expect(changed.status).toBe(200);
    const after = await read();
    expect(after).toMatchObject({ values: { size: 3 }, secrets: { key: true } });
    expect(await all()).toContainEqual({ pluginId: "namer", settings: after });
    const { payload } = await client.next("plugin.settings.changed");
    expect(payload).toEqual({ pluginId: "namer", revision: after.revision });
    client.close();
  });
});
