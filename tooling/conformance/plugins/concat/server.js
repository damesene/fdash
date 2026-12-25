// A download format: the bytes of every file of the inputs one after another, folders walked depth first
// and by name. A file named `__fail` makes it fail once the bytes before it are written.

// biome-ignore lint/style/noDefaultExport: the plugin host loads the default export.
export default {
  create(host) {
    const filesIn = async (call, path) => {
      const entry = await host.files.stat(call.id, path);
      if (entry.kind === "file") return [{ path, name: entry.name.val }];
      const children = [];
      let cursor;
      do {
        const page = await host.files.listDir(call.id, path, cursor);
        children.push(...page.entries);
        cursor = page.cursor;
      } while (cursor !== undefined);
      children.sort((a, b) => (a.name.val < b.name.val ? -1 : 1));
      const found = [];
      for (const { name } of children)
        found.push(...(await filesIn(call, { ...path, segments: [...path.segments, name] })));
      return found;
    };
    const copy = async (call, path, out) => {
      const input = await host.files.read(call.id, path);
      for (;;) {
        const chunk = await host.bytes.read(input, 1_048_576);
        if (chunk.length === 0) return;
        await host.bytes.write(out, chunk);
      }
    };

    return {
      lifecycle: {
        hello: () => ({
          apiVersion: "0.6.0",
          requires: ["operation.streams", "files.read"],
          uses: ["operation.download"],
        }),
        activate: () => undefined,
        deactivate: () => undefined,
      },
      operations: {
        async run(call, { inputs, outputs }) {
          const out = await host.bytes.open(call.id);
          if ((await host.outputs.begin(call.id, outputs[0], out)) === "skip") return;
          for (const input of inputs) {
            for (const { name, path } of await filesIn(call, input)) {
              if (name === "__fail") {
                host.bytes.abort(out);
                throw Object.assign(new Error("concat failed"), { code: "ioError" });
              }
              await copy(call, path, out);
            }
          }
          await host.bytes.finish(out);
        },
      },
    };
  },
};
