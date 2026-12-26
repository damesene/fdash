import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  DEVICE_KIND_HEADER,
  PluginColumnResponseSchema,
  PluginCommandResultSchema,
  PluginSettingsResponseSchema,
  revisionTag,
  ScreenUpdateSchema,
} from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import { type CoreFolders, type TestedCore, useTestedCore } from "../harness/core.ts";
import { EventClient } from "../harness/events.ts";
import { answersOfEveryFunction } from "../harness/every-function.ts";
import { addPlugin, reportOf } from "../harness/plugins.ts";
import { change, inMedia, jobIn, refusal, succeeded } from "../harness/requests.ts";

/** A plugin that tells the size of its settings wherever its code runs. */
const SERVER = `const text = (content) => ({ tag: "showMessage", val: { level: "info", text: content } });
const SCHEMA = { type: "object", properties: { note: { type: "string" } } };
export default {
  create(host) {
    const size = async (call) => String((await host.settings.get(call.id)).size ?? "none");
    return {
      lifecycle: {
        hello: () => ({ apiVersion: "0.6.1", requires: [], uses: ["screens"] }),
        activate() {},
        deactivate() {},
      },
      commands: {
        async invoke(call, { commandId, formValues }) {
          if (commandId === "teller.task")
            return { tag: "startTask", val: { taskId: "size", input: null } };
          if (commandId === "teller.form")
            return {
              tag: "openForm",
              val: { title: "Form", schema: SCHEMA, submitCommand: "teller.say" },
            };
          return text(await size(call));
        },
      },
      columns: {
        compute: async (call, _column, entries) => {
          const value = await size(call);
          return entries.map(() => value);
        },
      },
      tasks: {
        async run(call) {
          const columns = [{ id: "size", title: "Size", kind: "text" }];
          return { report: { columns, rows: [{ size: await size(call) }] } };
        },
      },
      screens: {
        async run(call) {
          for (let version = 1; ; version += 1) {
            const elements = [{ type: "text", id: "size", text: await size(call) }];
            host.screen.update(call.id, { version, answers: version - 1, elements });
            await host.screen.next(call.id);
          }
        },
      },
    };
  },
};
`;

const SETTINGS = { size: { type: "integer" } };

async function addTeller({ plugins }: CoreFolders, properties: object = SETTINGS): Promise<void> {
  const folder = join(plugins, "teller");
  await mkdir(folder, { recursive: true });
  const command = (id: string) => ({ id: `teller.${id}`, title: id, placements: ["palette"] });
  const manifest = {
    ...{ id: "teller", name: "Teller", version: "1.0.0", api: "^0.6.1", entry: { server: "server.js" } },
    capabilities: { uses: ["screens"] },
    contributes: {
      commands: ["say", "form", "task"].map(command),
      columns: [{ id: "teller.size", title: "Size", type: "text" }],
      screens: [{ id: "teller.screen", title: "Size" }],
      settings: { type: "object", properties },
    },
  };
  await writeFile(join(folder, "manifest.json"), JSON.stringify(manifest));
  await writeFile(join(folder, "server.js"), SERVER);
}

/** The header of the web app on such a device; none on a computer. */
const on = (device: string | undefined): Record<string, string> =>
  device === undefined ? {} : { [DEVICE_KIND_HEADER]: device };

/** Gives the plugin the size 1 everywhere and 2 on a phone. */
async function chooseSizes(core: TestedCore, plugin: string): Promise<void> {
  const settings = `/plugins/${plugin}/settings`;
  const sizes = [
    ["", 1],
    ["?set=phone", 2],
  ] as const;
  for (const [set, size] of sizes) {
    const { revision } = PluginSettingsResponseSchema.parse(await (await core.request(settings)).json());
    const based = { "if-match": revisionTag(revision) };
    const changed = await change(core, "PATCH", settings + set, { values: { size } }, based);
    expect(changed.status).toBe(200);
  }
}

/** The kind of device and the size that holds there; one that fdash has no values for is as none. */
const DEVICES = [
  [undefined, "1"],
  ["phone", "2"],
  ["watch", "1"],
] as const;

describe("the settings a plugin gets", { timeout: 60_000 }, () => {
  const core = useTestedCore({
    plugins: true,
    prepare: async (folders) => {
      await addTeller(folders);
      await writeFile(join(folders.media, "a.txt"), "hello");
    },
  });
  const run = async (command: string, device: string | undefined) => {
    const context = { selection: [], cwd: inMedia(), layout: "single", pointer: "coarse" };
    const path = `/plugins/teller/commands/teller.${command}`;
    const response = await change(core(), "POST", path, context, on(device));
    expect(response.status).toBe(200);
    return PluginCommandResultSchema.parse(await response.json());
  };

  it("are those of the device that ran a command, answered a form or shows a column", async () => {
    await chooseSizes(core(), "teller");
    for (const [device, size] of DEVICES) {
      expect(await run("say", device)).toMatchObject({ type: "message", text: size });

      // The form was opened elsewhere: what counts is where it is answered.
      const opened = await run("form", undefined);
      if (opened.type !== "form") throw new Error("The command opened no form");
      const form = `/plugins/teller/forms/${opened.form.id}`;
      const answered = await change(core(), "POST", form, { values: { note: "x" } }, on(device));
      expect(await answered.json()).toMatchObject({ type: "message", text: size });

      // Twice, so that the second answer may be a kept one, of the same kind of device.
      for (const _ of [1, 2]) {
        const paths = { paths: [inMedia("a.txt")] };
        const column = await change(core(), "POST", "/plugins/teller/columns/teller.size", paths, on(device));
        expect(PluginColumnResponseSchema.parse(await column.json()).values).toEqual([size]);
      }
    }
  });

  it("are those of the device that started a task, in its job", async () => {
    await chooseSizes(core(), "teller");
    for (const [device, size] of DEVICES) {
      const started = await run("task", device);
      if (started.type !== "task") throw new Error("The command started no task");
      succeeded(await jobIn(core(), started.job.id, "succeeded", "failed"));
      expect((await reportOf(core(), started.job.id)).rows).toEqual([{ size }]);
    }
  });

  it("are those of the device that opened a screen, and a screen that is open reads new ones", async () => {
    await chooseSizes(core(), "teller");
    const events = await EventClient.welcomed(core());
    const screen = "/plugins/teller/screens/teller.screen";
    for (const [device, size] of DEVICES) {
      const session = randomUUID();
      const shown = async (version: number) => {
        const { payload } = await events.next("screen.changed", ({ payload: { session: of, update } }) => {
          return of === session && ScreenUpdateSchema.safeParse(update).data?.version === version;
        });
        return ScreenUpdateSchema.parse(payload.update).elements;
      };
      const body = { session, opening: { locale: "en" } };
      expect((await change(core(), "POST", screen, body, on(device))).status).toBe(204);
      expect(await shown(1)).toMatchObject([{ text: size }]);
      if (device !== "phone") continue;

      const { revision } = PluginSettingsResponseSchema.parse(
        await (await core().request("/plugins/teller/settings")).json(),
      );
      const based = { "if-match": revisionTag(revision) };
      const values = { values: { size: 3 } };
      await change(core(), "PATCH", "/plugins/teller/settings?set=phone", values, based);
      await events.next("plugin.settings.changed", ({ payload }) => payload.pluginId === "teller");
      // What the web app tells the screen then, from whatever device.
      const messages = [{ n: 1, type: "settings" }];
      expect((await change(core(), "POST", `${screen}/messages`, { session, messages })).status).toBe(204);
      expect(await shown(2)).toMatchObject([{ text: "3" }]);
    }
    events.close();
  });

  it("are not asked for by a malformed name of a device", async () => {
    for (const device of ["Phone", "a phone", "9", "x".repeat(33)]) {
      await refusal(await core().request("/me", { headers: on(device) }), 400, "VALIDATION_ERROR");
      const context = { selection: [], cwd: inMedia(), layout: "single", pointer: "coarse" };
      const command = "/plugins/teller/commands/teller.say";
      const refused = await change(core(), "POST", command, context, on(device));
      await refusal(refused, 400, "VALIDATION_ERROR");
    }
  });
});

describe("a setting that becomes a secret", { timeout: 60_000 }, () => {
  let folders: CoreFolders | undefined;
  const text = { type: "string" };
  const core = useTestedCore({
    plugins: true,
    prepare: async (created) => {
      folders = created;
      await addTeller(created, { size: text, other: text });
    },
  });

  it("no longer has the value a phone had of its own", async () => {
    const settings = "/plugins/teller/settings";
    const read = async (response: Promise<Response>) =>
      PluginSettingsResponseSchema.parse(await (await response).json());
    const save = async (set: string, values: object) => {
      const { revision } = await read(core().request(settings));
      const based = { "if-match": revisionTag(revision) };
      return read(change(core(), "PATCH", settings + set, { values }, based));
    };
    const sizeOnPhone = async () => {
      const context = { selection: [], cwd: inMedia(), layout: "single", pointer: "coarse" };
      const command = "/plugins/teller/commands/teller.say";
      const answer = await change(core(), "POST", command, context, on("phone"));
      return PluginCommandResultSchema.parse(await answer.json());
    };
    const startWith = async (size: object) => {
      if (folders === undefined) throw new Error("The core has no folders");
      await change(core(), "POST", "/system/restart", { mode: "now" });
      await core().ended();
      await addTeller(folders, { size, other: text });
      await core().startAgain();
    };
    await save("", { size: "everywhere" });
    await save("?set=phone", { size: "phone" });
    expect(await sizeOnPhone()).toMatchObject({ text: "phone" });

    await startWith({ ...text, secret: true });
    expect(await sizeOnPhone()).toMatchObject({ text: "everywhere" });

    // The next change drops it for good: it is not back when the field is no secret any more.
    await save("", { other: "x" });
    await startWith(text);
    expect((await read(core().request(settings))).sets.phone).toEqual({});
    expect(await sizeOnPhone()).toMatchObject({ text: "everywhere" });
  });
});

describe("the settings a WebAssembly plugin gets in a task", { timeout: 60_000 }, () => {
  const core = useTestedCore({
    plugins: true,
    prepare: ({ plugins }) =>
      addPlugin(plugins, "component", "wasm", {
        ...{ commands: [], uses: ["frame.tasks"], settings: SETTINGS },
      }),
  });

  it("are those of the device that started it", async () => {
    await chooseSizes(core(), "component");
    await writeFile(join(core().media, "a.txt"), "hello");
    for (const [device, size] of DEVICES) {
      const headers = { "idempotency-key": `settings-${device ?? "none"}`, ...on(device) };
      // Nobody answers there; what `http.fetch` says does not matter here.
      const answers = await answersOfEveryFunction(core(), "component", "127.0.0.1:9", headers);
      expect(answers["settings.get"]).toBe(`{"size":${size}}`);
    }
  });
});
