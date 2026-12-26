import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  DEVICE_KIND_HEADER,
  PluginColumnResponseSchema,
  PluginCommandResultSchema,
  PluginSettingsResponseSchema,
  revisionTag,
} from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import { type CoreFolders, type TestedCore, useTestedCore } from "../harness/core.ts";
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
        hello: () => ({ apiVersion: "0.6.1", requires: [], uses: [] }),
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
    contributes: {
      commands: ["say", "form", "task"].map(command),
      columns: [{ id: "teller.size", title: "Size", type: "text" }],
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
