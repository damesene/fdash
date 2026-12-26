import { describe, expect, it } from "vitest";
import { actions, definePlugin } from "../define-plugin.ts";
import { utf8Bytes, utf8Text } from "../utf8.ts";
import { createPluginHarness } from "./harness.ts";

const manifest = {
  id: "demo",
  name: "Demo",
  version: "1.0.0",
  api: "^0.6.1",
  capabilities: { requires: ["commands", "tasks"], uses: ["kv.user"] },
  permissions: { fs: "read", network: ["api.example.org"] },
  contributes: {
    columns: [{ id: "demo.length", title: "Length", type: "number" }],
    commands: [
      { id: "demo.count", title: "Count", placements: ["palette"] },
      { id: "demo.ask", title: "Ask", placements: ["palette"] },
    ],
  },
};

const plugin = definePlugin({
  requires: ["commands", "tasks"],
  uses: ["kv.user"],
  commands: {
    "demo.count": (request) => actions.startTask("count", { size: request.selection.length }),
    "demo.hidden": () => actions.none(),
    // Asks for a name, then runs again with the answer.
    "demo.ask": (request) =>
      request.formValues === undefined
        ? actions.openForm({
            title: "Name",
            schema: { type: "object", properties: { name: { type: "string" } } },
            initialValues: { name: "a" },
            submitCommand: "demo.ask",
            context: 3,
          })
        : actions.message(
            "info",
            `${JSON.stringify(request.formValues)} ${JSON.stringify(request.formContext)}`,
          ),
  },
  columns: {
    "demo.length": (entries) => entries.map((entry) => (entry.kind === "file" ? (entry.size ?? 0) : null)),
  },
  tasks: {
    async count(_input, t) {
      const names: string[] = [];
      for await (const entry of t.files.list({
        rootId: "test",
        mounts: [],
        segments: [{ tag: "text", val: "docs" }],
      })) {
        names.push(entry.name.val);
      }
      let bytes = 0;
      for await (const chunk of t.files.read({
        rootId: "test",
        mounts: [],
        segments: [
          { tag: "text", val: "docs" },
          { tag: "text", val: "a.txt" },
        ],
      })) {
        bytes += chunk.length;
      }
      t.progress({ itemsDone: names.length });
      await t.kv.set("user", "last", names.length);
      t.log.write("info", "counted", { bytes });
      return {
        report: {
          columns: [{ id: "n", title: "N", kind: "number" }],
          rows: [{ n: bytes }, { names }] as never,
        },
      };
    },
    async lookup(input, t) {
      const answer = await t.ask({
        title: "Go?",
        message: "Really?",
        choices: [{ id: "yes", label: "Yes" }],
      });
      if (answer.choice !== "yes") return {};
      const response = await t.http.fetch({
        url: typeof input === "string" ? input : "",
        headers: [{ name: "Accept", value: "application/json" }],
      });
      const found = (await response.json()) as { title: string };
      return {
        report: { columns: [], rows: [{ title: found.title, type: response.header("content-type") ?? "" }] },
      };
    },
  },
  operations: {
    async pack(_input, ctx) {
      await ctx.outputs.mkdir(ctx.request.outputs[0] ?? ctx.request.inputs[0]!);
      async function* data() {
        yield utf8Bytes("he");
        yield utf8Bytes("llo");
      }
      await ctx.outputs.write(
        { rootId: "test", mounts: [], segments: [{ tag: "text", val: "out.txt" }] },
        data(),
      );
    },
  },
  vfsProviders: {
    lines: {
      open: async (source) => {
        const text = utf8Text(await source.read(0, source.size));
        const lines = text.split("\n");
        const name = (index: number) => ({ tag: "text" as const, val: `line-${index}.txt` });
        return {
          stat: (path) => ({ name: path[0] ?? source.name, kind: path.length === 0 ? "directory" : "file" }),
          list: () =>
            lines.map((line, index) => ({ name: name(index), kind: "file" as const, size: line.length })),
          async *read(path) {
            const index = Number(path[0]?.val.slice(5, -4));
            yield utf8Bytes(lines[index] ?? "");
          },
        };
      },
    },
  },
});

describe("plugin test harness", () => {
  it("runs the handshake and refuses a plugin whose required capability is not offered", async () => {
    const harness = createPluginHarness(plugin, { manifest });
    expect(await harness.hello("task")).toEqual({
      apiVersion: "0.6.1",
      requires: ["commands", "tasks"],
      uses: ["kv.user"],
    });
    const poor = createPluginHarness(plugin, { manifest, capabilities: ["commands"] });
    await expect(poor.hello()).rejects.toThrow("tasks");
  });

  it("validates the manifest as fdash does", () => {
    expect(() => createPluginHarness(plugin, { manifest: { ...manifest, version: "one" } })).toThrow(
      "version",
    );
  });

  it("refuses an API range that does not begin at the version of the SDK", () => {
    for (const api of ["^0.5.0", "^0.6.0", "^0.6.2"])
      expect(() => createPluginHarness(plugin, { manifest: { ...manifest, api } })).toThrow(
        "The manifest does not fit this SDK",
      );
  });

  it("invokes only commands the manifest declares, with fdash's defaults", async () => {
    const harness = createPluginHarness(plugin, { manifest });
    expect(
      await harness.command("demo.count", { selection: [harness.path("a"), harness.path("b")] }),
    ).toEqual({
      tag: "startTask",
      val: { taskId: "count", input: { size: 2 } },
    });
    expect(() => harness.command("demo.hidden")).toThrow("not a command of the manifest");
    expect(harness.messages[0]).toMatchObject({
      to: "plugin",
      method: "commands.invoke",
      params: [{ layout: "dual" }],
    });
  });

  it("opens a form whose answer comes back to the command it names (plugin API 0.5)", async () => {
    const harness = createPluginHarness(plugin, { manifest });
    expect(await harness.command("demo.ask")).toMatchObject({
      tag: "openForm",
      val: { title: "Name", submitCommand: "demo.ask", context: 3 },
    });
    expect(await harness.command("demo.ask", { formValues: { name: "b" }, formContext: 3 })).toEqual(
      actions.message("info", '{"name":"b"} 3'),
    );
  });

  it("computes a column's values for the entries, in order (plugin API 0.5)", async () => {
    const harness = createPluginHarness(plugin, { manifest });
    const entry = (kind: "file" | "directory", size?: number) => ({
      path: harness.path("a"),
      kind,
      ...(size === undefined ? {} : { size }),
    });
    expect(await harness.columns("demo.length", [entry("file", 3), entry("directory")])).toEqual([3, null]);
    await expect(harness.columns("demo.other", [])).rejects.toThrow("Unknown column");
  });

  it("serves fake files, records progress, logs and the caller's key-value data", async () => {
    const harness = createPluginHarness(plugin, {
      manifest,
      files: { "docs/a.txt": "hello", "docs/b.bin": new Uint8Array(3), "docs/empty/": "" },
      chunkSize: 2,
      caller: { userId: "ann", displayName: "Ann" },
    });
    const result = await harness.task("count", null);
    expect(result.report?.rows).toEqual([{ n: 5 }, { names: ["a.txt", "b.bin", "empty"] }]);
    expect(harness.progress).toEqual([{ itemsDone: 3 }]);
    expect(harness.kv.get("user/ann/last")).toBe(3);
    expect(harness.logs).toEqual([{ level: "info", message: "counted", fields: { bytes: 5 } }]);
    expect(harness.messages.map((message) => `${message.to} ${message.method}`)).toEqual([
      "plugin tasks.run",
      "host files.listDir",
      "host files.read",
      "host job.progress",
      "host kv.set",
      "host log.write",
    ]);
  });

  it("tells a task whether the folders of its root can be changed", async () => {
    const stat = definePlugin({
      requires: ["tasks"],
      tasks: {
        stat: async (input, t) => {
          const { writable } = await t.files.stat(input as never);
          return { report: { columns: [], rows: [{ writable: writable ?? null }] } };
        },
      },
    });
    for (const readOnlyRoot of [false, true]) {
      const harness = createPluginHarness(stat, { files: { "docs/a.txt": "x" }, readOnlyRoot });
      const rows = async (path: string) =>
        (await harness.task("stat", harness.path(path) as never)).report?.rows;
      expect(await rows("docs")).toEqual([{ writable: !readOnlyRoot }]);
      expect(await rows("docs/a.txt")).toEqual([{ writable: null }]);
    }
  });

  it("refuses the keys and values fdash's store refuses", async () => {
    const store = definePlugin({
      requires: ["tasks"],
      uses: ["kv.user"],
      tasks: {
        set: async (input, t) => {
          const { key, value } = input as { key: string; value: string };
          await t.kv.set("user", key, value);
          return {};
        },
      },
    });
    const harness = createPluginHarness(store);
    // The quotes count too, and a letter with an accent has two bytes.
    const largest = "é".repeat(32 * 1024 - 1);
    await harness.task("set", { key: "k".repeat(256), value: largest });
    expect(harness.kv.size).toBe(1);
    for (const input of [
      { key: "", value: "x" },
      { key: "k".repeat(257), value: "x" },
      { key: "k", value: `${largest}x` },
    ]) {
      await expect(harness.task("set", input)).rejects.toMatchObject({ code: "invalidInput" });
    }
    expect(harness.kv.size).toBe(1);
  });

  it("enforces the manifest's file permission", async () => {
    const harness = createPluginHarness(plugin, {
      manifest: { ...manifest, permissions: { fs: "none" } },
      files: { "docs/a.txt": "x" },
    });
    await expect(harness.task("count", null)).rejects.toMatchObject({ code: "permissionDenied" });
  });

  it("answers questions with the test's handler and fails them without one", async () => {
    const harness = createPluginHarness(plugin, { answer: () => ({ choice: "no" }) });
    expect(await harness.task("lookup", "x")).toEqual({});
    await expect(createPluginHarness(plugin).task("lookup", "x")).rejects.toMatchObject({
      code: "unsupported",
    });
  });

  it("serves HTTP with the test's handler, only to the manifest's hosts", async () => {
    const requests: unknown[] = [];
    const harness = createPluginHarness(plugin, {
      manifest,
      answer: () => ({ choice: "yes" }),
      http: (request) => {
        requests.push(request);
        return {
          status: 200,
          headers: [{ name: "Content-Type", value: "application/json" }],
          body: '{"title":"Alien"}',
        };
      },
    });
    const result = await harness.task("lookup", "https://api.example.org/movie?id=1");
    expect(result.report?.rows).toEqual([{ title: "Alien", type: "application/json" }]);
    expect(requests).toEqual([
      {
        method: "GET",
        url: "https://api.example.org/movie?id=1",
        headers: [{ name: "Accept", value: "application/json" }],
        body: undefined,
      },
    ]);
    for (const url of [
      "https://evil.example.com/",
      "http://api.example.org:8080/",
      "https://u@api.example.org/",
    ]) {
      await expect(harness.task("lookup", url)).rejects.toMatchObject({ code: "permissionDenied" });
    }
    // The same rule as fdash's (M5-16): the URL is read as `fetch` reads it.
    await harness.task("lookup", "https://API.example.org:0443/movie?id=2");
    expect(requests).toHaveLength(2);
  });

  it("collects the outputs an operation writes", async () => {
    const harness = createPluginHarness(plugin);
    await harness.operation("pack", { inputs: [harness.path("in")], outputs: [harness.path("out")] });
    expect(harness.folders).toEqual(["out"]);
    expect(harness.writtenText("out.txt")).toBe("hello");
    const skipping = createPluginHarness(plugin, { decideOutput: () => "skip" });
    await skipping.operation("pack", { inputs: [skipping.path("in")], outputs: [skipping.path("out")] });
    expect(skipping.written.size).toBe(0);
  });

  it("mounts a source with a VFS provider and reads through it", async () => {
    const harness = createPluginHarness(plugin);
    const mount = await harness.mount("lines", utf8Bytes("one\ntwo"), "list.txt");
    expect((await mount.list("")).map((entry) => entry.name.val)).toEqual(["line-0.txt", "line-1.txt"]);
    expect(utf8Text(await mount.read("line-1.txt"))).toBe("two");
    await mount.close();
    expect(
      harness.messages.filter((message) => message.to === "host").map((message) => message.method),
    ).toEqual(["source.read"]);
  });

  it("ends a read with the file when the plugin asks for more, as fdash does", async () => {
    const sizes: number[] = [];
    const count = async (chunks: AsyncIterable<Uint8Array>) => {
      let size = 0;
      for await (const chunk of chunks) size += chunk.length;
      sizes.push(size);
    };
    const reads = definePlugin({
      tasks: {
        async ends(_input, t) {
          const path = { rootId: "test", mounts: [], segments: [{ tag: "text" as const, val: "a.txt" }] };
          for (const offset of [0, 3, 5, 50]) await count(t.files.read(path, { offset, length: 99 }));
          return {};
        },
      },
      vfsProviders: {
        ends: {
          async open(source) {
            for (const offset of [0, 3, 5, 50]) sizes.push((await source.read(offset, 99)).length);
            return {
              stat: () => ({ name: source.name, kind: "directory" }),
              list: () => [],
              async *read() {
                yield utf8Bytes("");
              },
            };
          },
        },
      },
    });
    const harness = createPluginHarness(reads, { files: { "a.txt": "hello" } });
    await harness.task("ends", null);
    await harness.mount("ends", utf8Bytes("hello"));
    expect(sizes).toEqual([5, 2, 0, 0, 5, 2, 0, 0]);
  });

  it("fails clearly when the plugin does not export what is called", async () => {
    const empty = createPluginHarness(definePlugin({}));
    await expect(empty.columns("demo.year", [])).rejects.toThrow("exports no 'columns'");
  });
});

describe("renditions", () => {
  const thumbs = definePlugin({
    uses: ["renditions", "frame.renditions"],
    renditions: {
      async image(source, ask, ctx) {
        const head = await source.read(1, 2);
        return {
          format: ask.formats[0] ?? "png",
          width: ask.maxEdge,
          height: 1,
          placeholder: {
            format: "thumbhash",
            value: ctx.offered("frame.renditions") ? "offered" : "missing",
          },
          bytes: Uint8Array.from([...head, source.size]),
        };
      },
    },
  });

  it("renders from the source through fdash and streams the image back", async () => {
    const harness = createPluginHarness(thumbs, { capabilities: ["renditions"] });
    await harness.hello();
    const made = await harness.render("image", Uint8Array.from([9, 8, 7, 6]), {
      maxEdge: 64,
      formats: ["jpeg"],
    });
    expect(made).toEqual({
      format: "jpeg",
      width: 64,
      height: 1,
      placeholder: { format: "thumbhash", value: "missing" },
      bytes: Uint8Array.from([8, 7, 4]),
    });
    await expect(harness.render("other", new Uint8Array(1))).rejects.toThrow(/Unknown rendition/);
  });

  it("tells the plugin which capabilities the handshake offered", async () => {
    const harness = createPluginHarness(thumbs, { capabilities: ["renditions", "frame.renditions"] });
    await harness.hello();
    expect((await harness.render("image", new Uint8Array(3))).placeholder?.value).toBe("offered");
  });
});

describe("text conversion", () => {
  it("round-trips UTF-8 and replaces invalid bytes", () => {
    const text = "aé€😀";
    expect(utf8Text(utf8Bytes(text))).toBe(text);
    expect(utf8Bytes("é")).toEqual(Uint8Array.from([0xc3, 0xa9]));
    expect(utf8Text(Uint8Array.from([0x61, 0xc3, 0x28, 0xff]))).toBe("a\ufffd(\ufffd");
  });
});
