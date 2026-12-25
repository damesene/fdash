// A provider of mounts: an `.arc` file is a JSON object of names and texts. One with the name
// `__crash` ends the plugin's process when it is opened, one with `__hang` never answers.

const text = (val) => ({ tag: "text", val });
const plan = (title, conflictPolicy, operation) => ({
  tag: "submitPlan",
  val: {
    title,
    conflictPolicy,
    operations: [{ tag: "pluginOperation", val: { input: null, ...operation } }],
  },
});

// biome-ignore lint/style/noDefaultExport: the plugin host loads the default export.
export default {
  create(host) {
    const mounts = new Map();

    const readText = async (stream) => {
      const chunks = [];
      for (;;) {
        const chunk = await host.bytes.read(stream, 65_536);
        if (chunk.length === 0) return Buffer.concat(chunks).toString("utf8");
        chunks.push(chunk);
      }
    };
    const writeFile = async (call, path, content) => {
      const out = await host.bytes.open(call.id);
      if ((await host.outputs.begin(call.id, path, out)) === "skip") return;
      await host.bytes.write(out, new TextEncoder().encode(content));
      await host.bytes.finish(out);
    };
    const entry = (archive, name) => {
      const content = archive[name];
      if (content === undefined) throw Object.assign(new Error("missing"), { code: "notFound" });
      return { name: text(name), kind: "file", size: Buffer.byteLength(content), mtimeMs: 0 };
    };

    return {
      lifecycle: {
        hello: () => ({
          apiVersion: "0.6.0",
          requires: ["commands", "vfs.provider", "operation.streams"],
          uses: [],
        }),
        activate: () => undefined,
        deactivate: () => undefined,
      },
      commands: {
        invoke(_call, { commandId, cwd, selection }) {
          if (commandId === "archive.unpack")
            return plan("Unpack", "overwrite", {
              operationId: "unpack",
              inputs: selection,
              declaredOutputs: [cwd],
            });
          const packed = { ...cwd, segments: [...cwd.segments, text("packed.arc")] };
          return plan("Pack", "ask", { operationId: "pack", inputs: selection, declaredOutputs: [packed] });
        },
      },
      vfs: {
        async open(call, { mount, sourceSize }) {
          const archive = JSON.parse(await readText(await host.source.read(call.id, mount, 0, sourceSize)));
          if ("__crash" in archive) process.exit(3);
          while ("__hang" in archive);
          mounts.set(mount, archive);
          return {};
        },
        stat(_call, mount, path) {
          if (path.length === 0) return { name: text(""), kind: "directory" };
          return entry(mounts.get(mount), path[0].val);
        },
        listDir(_call, mount) {
          const archive = mounts.get(mount);
          return { entries: Object.keys(archive).map((name) => entry(archive, name)) };
        },
        async read(call, mount, path) {
          const stream = await host.bytes.open(call.id);
          const content = new TextEncoder().encode(mounts.get(mount)[path[0].val]);
          // The reader takes the bytes only once it has the stream.
          void host.bytes.write(stream, content).then(() => host.bytes.finish(stream));
          return stream;
        },
        close(_call, mount) {
          mounts.delete(mount);
        },
      },
      operations: {
        async run(call, { inputs, operationId, outputs }) {
          const [output] = outputs;
          if (operationId === "pack") {
            const packed = {};
            for (const input of inputs)
              packed[input.segments.at(-1).val] = await readText(await host.files.read(call.id, input));
            await writeFile(call, output, JSON.stringify(packed));
            return;
          }
          const archive = JSON.parse(await readText(await host.files.read(call.id, inputs[0])));
          const within = (name) => ({
            ...output,
            segments: [...output.segments, ...name.split("/").map(text)],
          });
          for (const [name, content] of Object.entries(archive)) {
            // A name that ends so is a folder.
            if (name.endsWith("/")) await host.outputs.mkdir(call.id, within(name.slice(0, -1)));
            else await writeFile(call, within(name), content);
          }
        },
      },
    };
  },
};
