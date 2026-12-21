import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/**
 * Plugin packages for the plugin process tests, written as built-in plugins into `dir/<id>/`. The
 * server code uses the layer-1 host seam (`sdkVersion`, `requires`, `methods`); layer 2 replaces it
 * with `definePlugin` from the generated runtime interface.
 */
const SERVER_CODE = `
export default {
  sdkVersion: "0.1.0",
  requires: REQUIRES,
  activate() {},
  methods: {
    echo: (args) => ({ echoed: args ?? null }),
    pid: () => process.pid,
    crash: () => process.exit(3),
    hang: () => {
      for (;;) {}
    },
    write: async (args) => {
      const fs = await import("node:fs");
      fs.writeFileSync(args.path, "written by a plugin");
      return "written";
    },
  },
};
`;

export function writeTestPlugin(
  dir: string,
  id: string,
  options: { readonly requires?: readonly string[]; readonly serverCode?: string } = {},
): string {
  const folder = join(dir, id);
  mkdirSync(folder, { recursive: true });
  writeFileSync(
    join(folder, "manifest.json"),
    JSON.stringify({ id, name: id, version: "1.0.0", sdk: "^0.1.0", entry: { server: "server.js" } }),
  );
  writeFileSync(
    join(folder, "server.js"),
    options.serverCode ?? SERVER_CODE.replace("REQUIRES", JSON.stringify(options.requires ?? [])),
  );
  return folder;
}
