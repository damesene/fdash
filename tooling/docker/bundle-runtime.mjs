// Bundles the entry points of fdash's processes that run on Node (the plugin host and the desktop app's
// main process; for measurements and tests also the Node core, which does not ship) into one ES module
// each with Rolldown, for tooling/docker/stage-runtime.mjs (docs/architecture.md "Runtime bundles").
//
// - Input is the output of `tsc -b` (`dist/`), the code the process tests run. Workspace packages
//   and npm packages are bundled in; Node's built-ins and `electron` stay imports.
// - Every entry is bundled alone (no shared chunks) and keeps its path: the core forks the worker
//   and the plugin host by path, finds an orphaned worker by it, and looks up the application folder
//   and the preload relative to `import.meta.url`.
// - Not minified, so a stack trace and the file on disk stay readable (owner). No source maps: the
//   bundle is the compiled code.
import { copyFile, mkdir, readdir, realpath } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import { rolldown } from "rolldown";

/** The one process of Node under the Rust core too. */
export const PLUGIN_HOST_ENTRY = "apps/plugin-host/dist/main.js";
/** The processes a core forks (brief 7). */
export const FORKED_ENTRIES = ["apps/worker/dist/main.js", PLUGIN_HOST_ENTRY];
/** Every process of the Node core. */
export const SERVER_ENTRIES = ["apps/server/dist/main.js", ...FORKED_ENTRIES];

/**
 * Modules replaced in a bundle, by compiled file: what the repository finds through `node_modules`
 * lies next to the bundle in the staged runtime. The build fails when an entry that should contain
 * one no longer does, so a moved file cannot leave a lookup that only fails at run time.
 */
const REPLACED = {
  "apps/plugin-host/dist/wasm/jco-vendor.js": {
    entry: "apps/plugin-host/dist/main.js",
    code: 'export function jcoVendorFolder() {\n  return new URL("./vendor/jco-transpile/", import.meta.url);\n}\n',
  },
};

/** The files of jco-transpile's bindings generator the plugin host loads (`wasm/bindgen.ts`). */
const JCO_GENERATOR = /^js-component-bindgen-component(-instantiation\.js|\.core\d*\.wasm)$/;

/** Optional native addons of `ws`, which it works without (`try { require(...) } catch {}`). */
const OPTIONAL = ["bufferutil", "utf-8-validate"];

/** The folder of the npm package a bundled module belongs to, undefined for fdash's own code. */
function packageFolder(moduleId) {
  const parts = moduleId.split(sep);
  const index = parts.lastIndexOf("node_modules");
  if (index < 0) return undefined;
  return parts.slice(0, index + (parts[index + 1].startsWith("@") ? 3 : 2)).join(sep);
}

async function bundleEntry(repo, target, entry) {
  const replaced = new Set();
  const bundle = await rolldown({
    input: join(repo, entry),
    platform: "node",
    external: ["electron", ...OPTIONAL],
    // An import that does not resolve would become a missing package at run time.
    onLog(level, log, handler) {
      if (log.code === "UNRESOLVED_IMPORT") throw new Error(`${entry}: ${log.message}`);
      handler(level, log);
    },
    plugins: [
      {
        name: "fdash-replace-modules",
        load(id) {
          const file = relative(repo, id).split(sep).join("/");
          if (!Object.hasOwn(REPLACED, file)) return null;
          replaced.add(file);
          return { code: REPLACED[file].code };
        },
      },
    ],
  });
  const { output } = await bundle.write({
    file: join(target, entry),
    format: "esm",
    codeSplitting: false,
    minify: false,
    sourcemap: false,
    // Class and function names as written: logs and errors show them.
    keepNames: true,
  });
  await bundle.close();
  for (const [file, { entry: owner }] of Object.entries(REPLACED)) {
    if (owner === entry && !replaced.has(file)) throw new Error(`${entry} no longer contains ${file}`);
  }
  if (output.length !== 1) {
    throw new Error(
      `${entry} became ${output.length} files: ${output.map((file) => file.fileName).join(", ")}`,
    );
  }
  return output[0].moduleIds;
}

/** Copies the bindings generator next to the plugin host's bundle; returns its package folder. */
async function copyJcoGenerator(repo, target) {
  const jco = await realpath(join(repo, "apps/plugin-host/node_modules/@bytecodealliance/jco-transpile"));
  const folder = join(target, "apps/plugin-host/dist/vendor/jco-transpile");
  await mkdir(folder, { recursive: true });
  for (const file of await readdir(join(jco, "vendor"))) {
    if (JCO_GENERATOR.test(file)) await copyFile(join(jco, "vendor", file), join(folder, file));
  }
  return jco;
}

/**
 * Bundles `entries` (such as `apps/worker/dist/main.js`, relative to `repo`) to the same paths below
 * `target`, with the files the plugin host loads at run time. Returns the folders of the npm packages
 * shipped this way, for their licences.
 */
export async function bundleRuntime({ repo, target, entries }) {
  const folders = new Set();
  for (const entry of entries) {
    for (const id of await bundleEntry(repo, target, entry)) {
      const folder = packageFolder(id);
      if (folder !== undefined) folders.add(folder);
    }
  }
  if (entries.includes("apps/plugin-host/dist/main.js")) folders.add(await copyJcoGenerator(repo, target));
  return folders;
}
