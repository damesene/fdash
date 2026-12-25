// Copies the built-in plugins as they ship (tooling/docker/stage-runtime.mjs, the core benchmark's
// bundled runtime in tooling/bench): manifest, built entries and assets per folder (brief 8.3).
import { cpSync, existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, join, relative } from "node:path";

/** Built outputs that are not needed at run time (tests, declarations, source maps, build info). */
const DROPPED_FILE = /(\.test\.js|\.d\.ts|\.map|\.tsbuildinfo)$/;
/** Server code. Only the one the manifest names ships: the other form of a plugin may lie beside it from another build. */
const SERVER_CODE = /^dist[\\/]server\.\w+$/;
/** What belongs to a plugin's package; everything else in its folder is source or build configuration. */
const PACKAGE = [
  "manifest.json",
  // Says that the JavaScript in `dist/` is made of modules.
  "package.json",
  "dist",
  "icons",
  "assets",
  "README.md",
  "LICENSE",
  "THIRD-PARTY-NOTICES.md",
];

export function stageBuiltinPlugins(repo, target) {
  for (const plugin of readdirSync(join(repo, "plugins"))) {
    const folder = join(repo, "plugins", plugin);
    if (!existsSync(join(folder, "manifest.json"))) continue;
    const { entry: code } = JSON.parse(readFileSync(join(folder, "manifest.json"), "utf8"));
    const server = code?.server === undefined ? undefined : join(code.server);
    const ships = (source) => {
      const path = relative(folder, source);
      return !DROPPED_FILE.test(basename(path)) && (path === server || !SERVER_CODE.test(path));
    };
    for (const entry of PACKAGE) {
      if (!existsSync(join(folder, entry))) continue;
      cpSync(join(folder, entry), join(target, "plugins", plugin, entry), {
        recursive: true,
        filter: (source) => statSync(source).isDirectory() || ships(source),
      });
    }
  }
}
