// Bundles the entry points of fdash's processes that run on Node (the plugin host and the desktop app's
// main process) into one ES module each with Rolldown, for tooling/docker/stage-runtime.mjs (docs/architecture.md "Runtime bundles").
//
// - Input is the output of `tsc -b` (`dist/`), the code the process tests run. Workspace packages
//   and npm packages are bundled in; Node's built-ins and `electron` stay imports.
// - Every entry is bundled alone (no shared chunks) and keeps its path: the core starts the plugin host by
//   its path, and the desktop app looks up the application folder and the preload relative to `import.meta.url`.
// - Not minified, so a stack trace and the file on disk stay readable (owner). No source maps: the
//   bundle is the compiled code.
import { join, sep } from "node:path";
import { rolldown } from "rolldown";

/** The one process of a core that runs on Node. */
export const PLUGIN_HOST_ENTRY = "apps/plugin-host/dist/main.js";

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
  const bundle = await rolldown({
    input: join(repo, entry),
    platform: "node",
    external: ["electron", ...OPTIONAL],
    // An import that does not resolve would become a missing package at run time.
    onLog(level, log, handler) {
      if (log.code === "UNRESOLVED_IMPORT") throw new Error(`${entry}: ${log.message}`);
      handler(level, log);
    },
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
  if (output.length !== 1) {
    throw new Error(
      `${entry} became ${output.length} files: ${output.map((file) => file.fileName).join(", ")}`,
    );
  }
  return output[0].moduleIds;
}

/**
 * Bundles `entries` (such as `apps/plugin-host/dist/main.js`, relative to `repo`) to the same paths below
 * `target`. Returns the folders of the npm packages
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
  return folders;
}
