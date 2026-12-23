import { execFile } from "node:child_process";
import { cpSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const REPOSITORY = fileURLToPath(new URL("../../../../", import.meta.url));
const RENDITIONS = join(REPOSITORY, "plugins", "renditions");

/** Builds the built-in renditions plugin (Vite) and copies its package into `dir/renditions`. */
export async function installRenditionsPlugin(dir: string): Promise<string> {
  // Started through Node, not through pnpm, whose command on Windows is a script `execFile` cannot start.
  const vite = join(REPOSITORY, "node_modules", "vite", "bin", "vite.js");
  await promisify(execFile)(process.execPath, [vite, "build"], { cwd: RENDITIONS, maxBuffer: 16 << 20 });
  const folder = join(dir, "renditions");
  mkdirSync(folder, { recursive: true });
  cpSync(join(RENDITIONS, "manifest.json"), join(folder, "manifest.json"));
  cpSync(join(RENDITIONS, "dist"), join(folder, "dist"), { recursive: true });
  return folder;
}

/** The module of wasm-vips the plugin build ships, for making test images in the test process. */
export const VIPS_MODULE = join(RENDITIONS, "dist", "vendor", "wasm-vips", "vips-node.mjs");

/**
 * A third-party plugin in `dir/probe` that asks for worker threads in its manifest and renders
 * `.probe` files into a report of what its process may do: whether Node's permission model lets
 * it start workers and whether its handshake offered `wasm.threads`.
 */
export function writeProbePlugin(dir: string): void {
  const folder = join(dir, "probe");
  mkdirSync(folder, { recursive: true });
  writeFileSync(
    join(folder, "manifest.json"),
    JSON.stringify({
      id: "probe",
      name: "Probe",
      version: "1.0.0",
      sdk: "^0.5.0",
      entry: { server: "server.js" },
      capabilities: { requires: ["renditions"], uses: ["wasm.threads"] },
      activation: ["onRendition:probe"],
      permissions: { fs: "read", network: [] },
      contributes: { renditions: [{ id: "probe", extensions: [".probe"] }] },
    }),
  );
  writeFileSync(
    join(folder, "server.js"),
    `export default {
  create(host) {
    let offered = [];
    return {
      lifecycle: {
        hello: (hello) => {
          offered = hello.capabilities;
          return { sdkVersion: "0.5.0", requires: ["renditions"], uses: ["wasm.threads"] };
        },
        activate() {},
        deactivate() {},
      },
      renditions: {
        async render(call) {
          const stream = await host.bytes.open(call.id);
          void (async () => {
            await host.bytes.write(stream, new Uint8Array([1, 2, 3]));
            await host.bytes.finish(stream);
          })();
          const worker = globalThis.process.permission.has("worker");
          return {
            format: "png",
            width: 1,
            height: 1,
            placeholder: { format: "probe", value: "worker=" + worker + " threads=" + offered.includes("wasm.threads") },
            bytes: stream,
          };
        },
      },
    };
  },
};
`,
  );
}
