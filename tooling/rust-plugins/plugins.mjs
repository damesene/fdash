// The built-in plugins in Rust and where they are built.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const here = fileURLToPath(new URL(".", import.meta.url));
export const repo = join(here, "../..");
export const workspace = join(repo, "plugins");
export const cache = join(repo, "node_modules/.cache/fdash-plugins");
/** The same as in plugins/.cargo/config.toml. */
export const target = join(cache, "target");
export const TARGET = "wasm32-unknown-unknown";

/** `features`: of the crate; `c`: has C in it, so it needs clang. */
export const PLUGINS = {
  checksum: { folder: "checksum", crate: "fdash-checksum", component: "checksum/dist/server.wasm" },
  renditions: {
    folder: "renditions",
    crate: "fdash-renditions",
    component: "renditions/dist/server.wasm",
    c: true,
  },
  "archive-zip": {
    folder: "archive-zip/plugin",
    crate: "fdash-archive-zip",
    component: "archive-zip/dist/server.wasm",
  },
};
/** Not plugins but the parts of one, for the tests that both forms of it share (tests/). */
const TESTING = {
  "renditions-testing": {
    folder: "renditions",
    crate: "fdash-renditions",
    features: "testing",
    component: "../node_modules/.cache/fdash-plugins/testing/renditions.wasm",
    c: true,
  },
  "archive-zip-testing": {
    folder: "archive-zip/testing",
    crate: "fdash-zip-testing",
    component: "../node_modules/.cache/fdash-plugins/testing/archive-zip.wasm",
  },
};
export const ALL = { ...PLUGINS, ...TESTING };

/** Whether fdash ships this plugin in Rust; one whose manifest still names its JavaScript form is only built. */
export const inRust = (folder) =>
  JSON.parse(readFileSync(join(folder, "manifest.json"), "utf8")).entry.runtime === "wasm";
/** The ids of the plugins that ship in Rust. */
export const shipped = () => Object.keys(PLUGINS).filter((id) => inRust(join(workspace, id)));
