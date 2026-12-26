import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  ListPluginSettingsResponseSchema,
  PluginSettingsResponseSchema,
  revisionTag,
  UserSettingsResponseSchema,
} from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import { type CoreFolders, useTestedCore } from "../harness/core.ts";
import { EventClient } from "../harness/events.ts";
import { change, inMedia, refusal } from "../harness/requests.ts";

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

const basedOn = (revision: number) => ({ "if-match": revisionTag(revision) });

describe("the user's settings of the phone", () => {
  const core = useTestedCore();
  const read = async () => {
    const response = await core().request("/me/settings");
    return UserSettingsResponseSchema.parse(await response.json());
  };
  const patch = async (query: string, body: unknown) => {
    const { revision } = await read();
    return change(core(), "PATCH", `/me/settings${query}`, body, basedOn(revision));
  };
  const saved = async (query: string, body: unknown) => {
    const response = await patch(query, body);
    const text = await response.text();
    expect(response.status, text).toBe(200);
    const settings = UserSettingsResponseSchema.parse(JSON.parse(text));
    expect(await read()).toEqual(settings);
    return settings;
  };

  it("have only what differs from everywhere", async () => {
    const before = await read();
    expect(before.sets).toEqual({ phone: {} });
    const phone = await saved("?set=phone", { theme: "dark", density: "compact" });
    // A density equal to that of everywhere is no difference.
    expect(phone.sets.phone).toEqual({ theme: "dark" });
    expect(phone.settings).toEqual(before.settings);
    expect(phone.revision).toBe(before.revision + 1);
    // It stays the phone's own when everywhere becomes the same.
    const same = await saved("", { theme: "dark" });
    expect(same).toMatchObject({ settings: { theme: "dark" }, sets: { phone: { theme: "dark" } } });
    const back = await saved("?set=phone", { theme: null });
    expect(back.sets).toEqual({ phone: {} });
    expect((await saved("", { theme: null })).settings.theme).toBe("system");
  });

  it("differ in the entries of keys and viewers, and in any other value as a whole", async () => {
    const actionBar = { browsing: ["view.refresh"], selection: [] };
    const keymap = { "view.refresh": ["F9"], "entry.delete": ["F8"] };
    await saved("", { keymap, defaultViewers: { ".log": "text.view" }, actionBar });
    const { sets, settings } = await saved("?set=phone", {
      keymap: { ...keymap, "entry.delete": ["Delete"] },
      defaultViewers: { ".log": "text.view", ".md": "markdown.view" },
      actionBar: { browsing: [], selection: [] },
      homeFolder: inMedia("Phone"),
    });
    expect(sets.phone).toEqual({
      keymap: { "entry.delete": ["Delete"] },
      defaultViewers: { ".md": "markdown.view" },
      actionBar: { browsing: [], selection: [] },
      homeFolder: inMedia("Phone"),
    });
    expect(settings).toMatchObject({ keymap, actionBar });
    expect(settings).not.toHaveProperty("homeFolder");
    const back = { keymap: null, defaultViewers: null, actionBar: null, homeFolder: null };
    expect((await saved("?set=phone", back)).sets).toEqual({ phone: {} });
  });

  it("have the settings of modules, each on its own", async () => {
    const off = { modules: { "thumbnails.shown": false } };
    const { settings, sets } = await saved("?set=phone", off);
    expect(settings.modules).toMatchObject({ "thumbnails.shown": true });
    expect(sets.phone).toEqual(off);
    const back = await saved("?set=phone", { modules: { "thumbnails.shown": null } });
    expect(back.sets).toEqual({ phone: {} });
    for (const modules of [{ "thumbnails.gone": true }, { "thumbnails.shown": "no" }])
      await refusal(await patch("", { modules }), 400, "VALIDATION_ERROR");
    expect(await read()).toEqual(back);
  });

  it("are of no other set", async () => {
    const before = await read();
    await refusal(await patch("?set=watch", { theme: "dark" }), 400, "VALIDATION_ERROR");
    expect(await read()).toEqual(before);
  });
});

describe("settings stored before there were sets", () => {
  const core = useTestedCore({ plugins: true, prepare: addNamer });

  it("hold everywhere", async () => {
    const stored = async (name: string, content: unknown) => {
      const folder = join(core().config, name);
      await mkdir(folder, { recursive: true });
      await writeFile(join(folder, "settings.json"), JSON.stringify(content));
    };
    const fresh = await core().request("/me/settings");
    const defaults = UserSettingsResponseSchema.parse(await fresh.json()).settings;
    const { theme: _, ...others } = defaults;
    await core().kill();
    await stored("users/owner", { schemaVersion: 3, revision: 5, settings: { ...others, theme: "dark" } });
    await stored("plugin-data/namer", { schemaVersion: 2, revision: 3, values: { size: 2, key: "k" } });
    await core().startAgain();
    const user = await core().request("/me/settings");
    expect(await user.json()).toEqual({
      revision: 5,
      settings: { ...defaults, theme: "dark" },
      sets: { phone: {} },
    });
    const plugin = await core().request("/plugins/namer/settings");
    expect(await plugin.json()).toMatchObject({
      revision: 3,
      values: { size: 2 },
      sets: { phone: {} },
      secrets: { key: true },
    });
  });
});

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
    const changed = await change(
      core(),
      "PATCH",
      "/plugins/namer/settings",
      { values: { key: "k", size: 3 } },
      basedOn(before.revision),
    );
    expect(changed.status).toBe(200);
    const after = await read();
    expect(after).toMatchObject({ values: { size: 3 }, secrets: { key: true } });
    expect(await all()).toContainEqual({ pluginId: "namer", settings: after });
    const { payload } = await client.next("plugin.settings.changed");
    expect(payload).toEqual({ pluginId: "namer", revision: after.revision });
    client.close();
  });

  it("have on the phone only what differs, and no secret", async () => {
    const patch = async (values: unknown) =>
      change(
        core(),
        "PATCH",
        "/plugins/namer/settings?set=phone",
        { values },
        basedOn((await read()).revision),
      );
    // The template is that of everywhere, its default.
    const response = await patch({ template: "{title}", size: 7 });
    expect(response.status).toBe(200);
    const changed = PluginSettingsResponseSchema.parse(await response.json());
    expect(changed.sets).toEqual({ phone: { size: 7 } });
    expect(changed.values.size).not.toBe(7);
    expect(await read()).toEqual(changed);

    for (const values of [{ key: "other" }, { key: null }, { size: 10 }, { gone: 1 }])
      await refusal(await patch(values), 400, "VALIDATION_ERROR");
    expect(await read()).toEqual(changed);
    expect((await patch({ size: null })).status).toBe(200);
    expect((await read()).sets).toEqual({ phone: {} });
  });
});
