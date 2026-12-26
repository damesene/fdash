import { mkdir, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { writeZip } from "@fdash-app/bench/zip-fixture";

/** A made-up plugin whose command says its version. */
export interface SmallPlugin {
  readonly id: string;
  readonly version: string;
  readonly api?: string;
  readonly network?: readonly string[];
}

const SERVER = (says: string) => `export default {
  create: () => ({
    lifecycle: {
      hello: () => ({ apiVersion: "0.6.0", requires: [], uses: [] }),
      activate() {},
      deactivate() {},
    },
    commands: { invoke: () => ({ tag: "showMessage", val: { level: "info", text: "${says}" } }) },
  }),
};
`;

/** The package of a small plugin; `folder` holds it while it is made. */
export async function smallPackage(folder: string, plugin: SmallPlugin): Promise<Buffer<ArrayBuffer>> {
  const { id, version, api = "^0.6.0", network = [] } = plugin;
  const manifest = {
    ...{ id, name: `Plugin ${id}`, version, api, entry: { server: "server.js" } },
    permissions: { fs: "none", network },
    contributes: { commands: [{ id: `${id}.say`, title: "Say", placements: ["palette"] }] },
  };
  const files = { "manifest.json": JSON.stringify(manifest), "server.js": SERVER(`${id} ${version}`) };
  const entries = Object.entries(files).map(([name, text]) => ({
    name,
    read: () => Promise.resolve(Buffer.from(text)),
  }));
  await mkdir(folder, { recursive: true });
  const file = join(folder, `${id}-${version}.fdplug`);
  await writeZip(file, entries);
  const bytes = Buffer.from(await readFile(file));
  await rm(file);
  return bytes;
}
