import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/**
 * A fake download format for the download process tests (ADR-0033), written as a built-in plugin
 * into `dir/concat/`. Its operation `concat` has the download role: it writes the bytes of every
 * file of its inputs (folders walked depth first, names sorted), unchanged and one after another,
 * into its one output, like a zip in store mode without headers. A file named `__fail` makes it
 * fail after the bytes before it were written.
 */
const SERVER_CODE = `
const text = (val) => ({ tag: "text", val });

export default {
  create(host) {
    const files = async (call, path, found) => {
      const entry = await host.files.stat(call.id, path);
      if (entry.kind === "file") {
        found.push({ path, name: entry.name.val });
        return;
      }
      const children = [];
      let cursor;
      do {
        const page = await host.files.listDir(call.id, path, cursor);
        children.push(...page.entries);
        cursor = page.cursor;
      } while (cursor !== undefined);
      children.sort((a, b) => (a.name.val < b.name.val ? -1 : 1));
      for (const child of children) {
        await files(call, { ...path, segments: [...path.segments, child.name] }, found);
      }
    };
    return {
      lifecycle: {
        hello: () => ({ sdkVersion: "0.3.0", requires: ["operation.streams", "files.read"], uses: ["operation.download"] }),
        activate() {},
        deactivate() {},
      },
      operations: {
        async run(call, request) {
          if (request.outputKind !== "download") throw Object.assign(new Error("not a download"), { code: "invalidInput" });
          const [output] = request.outputs;
          const found = [];
          for (const input of request.inputs) await files(call, input, found);
          const out = await host.bytes.open(call.id);
          if ((await host.outputs.begin(call.id, output, out)) === "skip") return;
          for (const file of found) {
            if (file.name === "__fail") {
              host.bytes.abort(out);
              throw Object.assign(new Error("concat failed"), { code: "ioError" });
            }
            const input = await host.files.read(call.id, file.path);
            for (;;) {
              const chunk = await host.bytes.read(input, 1048576);
              if (chunk.length === 0) break;
              await host.bytes.write(out, chunk);
            }
          }
          await host.bytes.finish(out);
        },
      },
    };
  },
};
`;

export function writeConcatPlugin(dir: string): void {
  const folder = join(dir, "concat");
  mkdirSync(folder, { recursive: true });
  writeFileSync(
    join(folder, "manifest.json"),
    JSON.stringify({
      id: "concat",
      name: "Concatenated files",
      version: "1.0.0",
      sdk: "^0.3.0",
      entry: { server: "server.js" },
      capabilities: { requires: ["operation.streams", "files.read"], uses: ["operation.download"] },
      activation: [],
      permissions: { fs: "read", network: [] },
      contributes: {
        operations: [
          {
            id: "concat",
            title: "Concatenate",
            output: "file",
            download: { label: "Concatenated", extension: ".cat", mime: "application/octet-stream" },
          },
        ],
      },
    }),
  );
  writeFileSync(join(folder, "server.js"), SERVER_CODE);
}
