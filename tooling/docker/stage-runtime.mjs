// Stages the runtime files of fdash into one folder: the Docker image's (Dockerfile, build stage)
// and, with `--desktop`, the desktop app's `resources/core` (tooling/desktop/stage-desktop.mjs).
//
// The runtime is a few hundred plain files, no `node_modules` and no links (docs/architecture.md
// "Runtime bundles"):
// - one bundled ES module per process at the path tsc gives it (tooling/docker/bundle-runtime.mjs);
// - what stays files: the WebAssembly bindings generator the plugin host loads at run time, the
//   static web bundle and the built-in plugins (manifest, built `dist/`, icons; no sources);
// - the licence texts, those of the bundled npm packages in THIRD-PARTY-LICENSES.md (ADR-0030).
//
// Run from the repository root after `pnpm build` with the normal install: a bundle takes only what
// its entry imports, so no filtered production install is needed.
//
// The staged tree is checked before it can ship (`tooling/release` `check-stage`): its shape, the
// licence texts and a web bundle built as `--core-version`, the build id the core reports.
//
// Usage: node tooling/docker/stage-runtime.mjs <target> [--desktop] [--core-version <version>]
import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { basename, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { BUNDLED_LICENCES_FILE, bundledLicences } from "../release/src/bundled-licences.ts";
import { emptyOutputFolder } from "../release/src/output-folder.ts";
import { bundleRuntime } from "./bundle-runtime.mjs";

/** The processes a core forks (brief 7). */
const FORKED_ENTRIES = ["apps/worker/dist/main.js", "apps/plugin-host/dist/main.js"];
const IMAGE_ENTRIES = ["apps/server/dist/main.js", ...FORKED_ENTRIES];
/** The Electron app's main process and its core, the server's composition without Fastify (ADR-0006). */
const DESKTOP_ENTRIES = [
  "apps/desktop/dist/main/main.js",
  "apps/desktop/dist/core/core-main.js",
  ...FORKED_ENTRIES,
];
/** The preload is one CommonJS file that needs only `electron`: copied, not bundled. */
const DESKTOP_PRELOAD = "apps/desktop/dist/preload/preload.cjs";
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
/** The repository's licence and notices, at the root of every staged tree (ADR-0030, M6-3). */
const ROOT_NOTICES = ["LICENSE", "THIRD-PARTY-NOTICES.md"];

const repo = resolve(".");
const usage =
  "Usage: node tooling/docker/stage-runtime.mjs <target folder> [--desktop] [--core-version <version>]";
let parsed;
try {
  parsed = parseArgs({
    allowPositionals: true,
    options: { desktop: { type: "boolean" }, "core-version": { type: "string" } },
  });
} catch {
  console.error(usage);
  process.exit(2);
}
if (parsed.positionals.length !== 1) {
  console.error(usage);
  process.exit(2);
}
const desktop = parsed.values.desktop === true;
/** The build id the core will report (`FDASH_VERSION`): the web bundle must have been built as it. */
const coreVersion = parsed.values["core-version"] ?? "dev";
const target = await emptyOutputFolder(parsed.positionals[0], repo);

function copyFile(path) {
  mkdirSync(join(target, path, ".."), { recursive: true });
  copyFileSync(join(repo, path), join(target, path));
}

for (const file of ROOT_NOTICES) copyFile(file);
// The core's version, and `"type": "module"` for the bundles below it.
const { name, version, license } = JSON.parse(readFileSync(join(repo, "package.json"), "utf8"));
writeFileSync(
  join(target, "package.json"),
  `${JSON.stringify({ name, version, license, private: true, type: "module" }, null, 2)}\n`,
);

const packages = await bundleRuntime({ repo, target, entries: desktop ? DESKTOP_ENTRIES : IMAGE_ENTRIES });
if (desktop) copyFile(DESKTOP_PRELOAD);
writeFileSync(join(target, BUNDLED_LICENCES_FILE), await bundledLicences(packages));

// The static web bundle: served as files, so no React or other web package is needed at run time.
cpSync(join(repo, "apps/web/dist"), join(target, "apps/web/dist"), { recursive: true });

// Built-in plugins: manifest, bundled entries and assets per folder (brief 8.3).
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

console.log(
  `Staged the ${desktop ? "desktop" : "image"} runtime into ${target} (${packages.size} npm packages bundled)`,
);
execFileSync(
  process.execPath,
  [join(repo, "tooling/release/src/cli.ts"), "check-stage", target, "--core-version", coreVersion],
  { stdio: "inherit" },
);
