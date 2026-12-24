import { copyFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

/** The JavaScript twin of `../pass`: a `.pass` file as a folder with one file in it, itself. */
const SERVER_CODE = `
const text = (val) => ({ tag: "text", val });
const PIECE = 1 << 20;
export default {
  create(host) {
    const sizes = new Map();
    const inner = (mount) => ({ name: text("inner.pass"), kind: "file", size: sizes.get(mount) });
    const piece = async (call, mount, offset, length) => {
      const stream = await host.source.read(call, mount, offset, length);
      const parts = [];
      for (;;) {
        const part = await host.bytes.read(stream, PIECE);
        if (part.length === 0) return parts;
        parts.push(part);
      }
    };
    return {
      lifecycle: {
        hello: () => ({ sdkVersion: "0.5.0", requires: ["vfs.provider"], uses: [] }),
        activate() {},
        deactivate() {},
      },
      vfs: {
        async open(call, request) {
          await piece(call.id, request.mount, 0, 1);
          sizes.set(request.mount, request.sourceSize);
          return {};
        },
        stat: (_call, mount, path) =>
          path.length === 0 ? { name: text(""), kind: "directory" } : inner(mount),
        listDir: (_call, mount) => ({ entries: [inner(mount)] }),
        async read(call, mount, _path, offset = 0, length = Number.POSITIVE_INFINITY) {
          const end = Math.min(sizes.get(mount), offset + length);
          const stream = await host.bytes.open(call.id);
          void (async () => {
            for (let at = offset; at < end; at += PIECE)
              for (const part of await piece(call.id, mount, at, Math.min(PIECE, end - at)))
                await host.bytes.write(stream, part);
            await host.bytes.finish(stream);
          })();
          return stream;
        },
        close: (_call, mount) => void sizes.delete(mount),
      },
    };
  },
};
`;

const COMPONENT = fileURLToPath(
  new URL("../../../.test-tmp/plugin-zip/plugins/pass/server.wasm", import.meta.url),
);

/** Writes the plugin as a built-in one into `folder/pass`. */
export function writePassPlugin(folder: string, runtime: "js" | "wasm"): void {
  const target = join(folder, "pass");
  mkdirSync(target, { recursive: true });
  const server = runtime === "js" ? "server.js" : "server.wasm";
  writeFileSync(
    join(target, "manifest.json"),
    JSON.stringify({
      id: "pass",
      name: "Pass",
      version: "1.0.0",
      sdk: "^0.5.0",
      entry: runtime === "js" ? { server } : { server, runtime },
      capabilities: { requires: ["vfs.provider"], uses: [] },
      activation: ["onVfsProvider:pass"],
      permissions: { fs: "read", network: [] },
      contributes: { vfsProviders: [{ id: "pass", label: "Pass", extensions: [".pass"] }] },
    }),
  );
  if (runtime === "js") writeFileSync(join(target, server), SERVER_CODE);
  else copyFileSync(COMPONENT, join(target, server));
}
