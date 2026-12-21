import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/**
 * A fake archive plugin for the mount process tests, written as a built-in plugin into
 * `dir/jsonarc/`. Its provider `arc` opens `.arc` files: JSON maps of file names to text, read
 * through `source.read` as a real archive plugin reads its file. An archive with the key
 * `__crash` ends the plugin process when opened; one with `__hang` never answers.
 * Its operation `unpack` writes each entry of its input archive into its directory output; the
 * command `jsonarc.unpack` proposes a plan unpacking the selection into the folder shown.
 */
const SERVER_CODE = `
const text = (val) => ({ tag: "text", val });
const enc = new TextEncoder();

export default {
  create(host) {
    const readAll = async (stream) => {
      const chunks = [];
      for (;;) {
        const chunk = await host.bytes.read(stream, 65536);
        if (chunk.length === 0) break;
        chunks.push(...chunk);
      }
      return JSON.parse(new TextDecoder().decode(new Uint8Array(chunks)));
    };
    const send = async (call, data) => {
      const stream = await host.bytes.open(call.id);
      void (async () => {
        await host.bytes.write(stream, enc.encode(data));
        await host.bytes.finish(stream);
      })();
      return stream;
    };
    const mounts = new Map();
    const entry = (archive, segment) => {
      const content = archive[segment.val];
      if (content === undefined) throw Object.assign(new Error("missing"), { code: "notFound" });
      return { name: segment, kind: "file", size: enc.encode(content).length, mtimeMs: 0 };
    };
    return {
      lifecycle: {
        hello: () => ({ sdkVersion: "0.1.0", requires: ["commands", "vfs.provider", "operation.streams"], uses: [] }),
        activate() {},
        deactivate() {},
      },
      commands: {
        invoke(call, request) {
          return {
            tag: "submitPlan",
            val: {
              title: "Unpack",
              conflictPolicy: "overwrite",
              operations: request.selection.map((archive) => ({
                tag: "pluginOperation",
                val: { operationId: "unpack", input: null, inputs: [archive], declaredOutputs: [request.cwd] },
              })),
            },
          };
        },
      },
      vfs: {
        async open(call, request) {
          const archive = await readAll(await host.source.read(call.id, request.mount, 0, request.sourceSize));
          if ("__crash" in archive) process.exit(3);
          if ("__hang" in archive) for (;;) {}
          mounts.set(request.mount, archive);
          return {};
        },
        stat(call, mount, path) {
          if (path.length === 0) return { name: text(""), kind: "directory" };
          return entry(mounts.get(mount), path[0]);
        },
        listDir(call, mount) {
          const archive = mounts.get(mount);
          return { entries: Object.keys(archive).map((name) => entry(archive, text(name))) };
        },
        read(call, mount, path) {
          return send(call, mounts.get(mount)[path[0].val]);
        },
        close(call, mount) {
          mounts.delete(mount);
        },
      },
      operations: {
        async run(call, request) {
          const [input] = request.inputs;
          const [output] = request.outputs;
          const archive = await readAll(await host.files.read(call.id, input));
          for (const [name, content] of Object.entries(archive)) {
            const target = { ...output, segments: [...output.segments, text(name)] };
            const stream = await host.bytes.open(call.id);
            if ((await host.outputs.begin(call.id, target, stream)) === "skip") {
              host.bytes.abort(stream);
              continue;
            }
            await host.bytes.write(stream, enc.encode(content));
            await host.bytes.finish(stream);
          }
        },
      },
    };
  },
};
`;

export function writeArchivePlugin(dir: string): void {
  const folder = join(dir, "jsonarc");
  mkdirSync(folder, { recursive: true });
  writeFileSync(
    join(folder, "manifest.json"),
    JSON.stringify({
      id: "jsonarc",
      name: "JSON archives",
      version: "1.0.0",
      sdk: "^0.1.0",
      entry: { server: "server.js" },
      capabilities: { requires: ["commands", "vfs.provider", "operation.streams"], uses: [] },
      activation: ["onVfsProvider:arc", "onCommand:jsonarc.unpack"],
      permissions: { fs: "read", network: [] },
      contributes: {
        commands: [{ id: "jsonarc.unpack", title: "Unpack", placements: ["palette"] }],
        vfsProviders: [{ id: "arc", label: "JSON archive", extensions: [".arc"] }],
        operations: [{ id: "unpack", title: "Unpack", output: "directory" }],
      },
    }),
  );
  writeFileSync(join(folder, "server.js"), SERVER_CODE);
}
