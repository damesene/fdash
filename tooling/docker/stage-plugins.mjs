// Copies the built-in plugins as they ship (tooling/docker/stage-runtime.mjs, the core benchmark's
// bundled runtime in tooling/bench): manifest, bundled entries and assets per folder (brief 8.3).
import { cpSync, existsSync, readdirSync, statSync } from "node:fs";
import { basename, join } from "node:path";

/** Built outputs that are not needed at run time (tests, declarations, source maps, build info). */
const DROPPED_FILE = /(\.test\.js|\.d\.ts|\.map|\.tsbuildinfo)$/;
/**
 * Plugin folder entries that are sources or build configuration, not part of the plugin package
 * (`third-party/` holds licence texts the build copies into `dist/licenses/`).
 */
const PLUGIN_SOURCES = new Set([
  ".turbo",
  "node_modules",
  "src",
  "third-party",
  "tsconfig.json",
  "vite.config.ts",
]);
export function stageBuiltinPlugins(repo, target) {
  for (const plugin of readdirSync(join(repo, "plugins"))) {
    const folder = join(repo, "plugins", plugin);
    if (!existsSync(join(folder, "manifest.json"))) continue;
    for (const entry of readdirSync(folder)) {
      if (PLUGIN_SOURCES.has(entry)) continue;
      cpSync(join(folder, entry), join(target, "plugins", plugin, entry), {
        recursive: true,
        filter: (source) => statSync(source).isDirectory() || !DROPPED_FILE.test(basename(source)),
      });
    }
  }
}
