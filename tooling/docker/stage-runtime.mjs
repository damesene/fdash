// Stages the runtime files of fdash into one folder: the Docker image's (Dockerfile, build stage)
// and, with `--desktop`, the desktop app's `resources/core` (tooling/desktop/stage-desktop.mjs).
// `--rust-core <folder>` holds the core: its executable, which is its own worker, and the licence texts of
// its crates (tooling/rust/stage-core.mjs). The Node core is not shipped.
//
// The runtime is a few hundred plain files, no `node_modules` and no links (docs/architecture.md
// "Runtime bundles"):
// - the core's executable, and one bundled ES module per process of Node at the path tsc gives it
//   (tooling/docker/bundle-runtime.mjs): the plugin host and the desktop app's main process;
// - what stays files: the WebAssembly bindings generator the plugin host loads at run time, the
//   static web bundle and the built-in plugins (manifest, built `dist/`, icons; no sources);
// - the licence texts, those of the bundled npm packages in THIRD-PARTY-LICENSES.md (ADR-0030).
//
// `--without-source-maps` leaves those of the web bundle out (the desktop app; docs/releasing.md "Source map
// of the web app").
//
// Run from the repository root after `pnpm build` with the normal install: a bundle takes only what
// its entry imports, so no filtered production install is needed.
//
// The staged tree is checked before it can ship (`tooling/release` `check-stage`): its shape, the
// licence texts and a web bundle built as `--core-version`, the build id the core reports.
//
// Usage: node tooling/docker/stage-runtime.mjs <target> --rust-core <folder> [--desktop] [--without-source-maps] [--core-version <version>]
import { execFileSync } from "node:child_process";
import { copyFileSync, cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { BUNDLED_LICENCES_FILE, bundledLicences } from "../release/src/bundled-licences.ts";
import { emptyOutputFolder } from "../release/src/output-folder.ts";
import { bundleRuntime, PLUGIN_HOST_ENTRY } from "./bundle-runtime.mjs";
import { stageBuiltinPlugins } from "./stage-plugins.mjs";

/** The Electron app's main process. */
const DESKTOP_MAIN = "apps/desktop/dist/main/main.js";
/** The preload is one CommonJS file that needs only `electron`: copied, not bundled. */
const DESKTOP_PRELOAD = "apps/desktop/dist/preload/preload.cjs";
/** The repository's licence and notices, at the root of every staged tree (ADR-0030, M6-3). */
const ROOT_NOTICES = ["LICENSE", "THIRD-PARTY-NOTICES.md"];

const repo = resolve(".");
const usage =
  "Usage: node tooling/docker/stage-runtime.mjs <target folder> --rust-core <folder> [--desktop] [--without-source-maps] [--core-version <version>]";
let parsed;
try {
  parsed = parseArgs({
    allowPositionals: true,
    options: {
      desktop: { type: "boolean" },
      "rust-core": { type: "string" },
      "without-source-maps": { type: "boolean" },
      "core-version": { type: "string" },
    },
  });
} catch {
  console.error(usage);
  process.exit(2);
}
const desktop = parsed.values.desktop === true;
const rustCore = parsed.values["rust-core"];
if (parsed.positionals.length !== 1 || rustCore === undefined) {
  console.error(usage);
  process.exit(2);
}
/** The build id the core will report (`FDASH_VERSION`): the web bundle must have been built as it. */
const coreVersion = parsed.values["core-version"] ?? "dev";
const target = await emptyOutputFolder(parsed.positionals[0], repo);

function copyFile(path) {
  mkdirSync(join(target, path, ".."), { recursive: true });
  copyFileSync(join(repo, path), join(target, path));
}

for (const file of ROOT_NOTICES) copyFile(file);
// The core's version (read by `apps/desktop` packaged-version.ts), and `"type": "module"` for the bundles below it.
const { name, version, license } = JSON.parse(readFileSync(join(repo, "package.json"), "utf8"));
writeFileSync(
  join(target, "package.json"),
  `${JSON.stringify({ name, version, license, private: true, type: "module" }, null, 2)}\n`,
);

const entries = desktop ? [DESKTOP_MAIN, PLUGIN_HOST_ENTRY] : [PLUGIN_HOST_ENTRY];
const packages = await bundleRuntime({ repo, target, entries });
cpSync(rustCore, target, { recursive: true });
if (desktop) copyFile(DESKTOP_PRELOAD);
writeFileSync(join(target, BUNDLED_LICENCES_FILE), await bundledLicences(packages));

// The static web bundle: served as files, so no React or other web package is needed at run time.
const withoutMaps = parsed.values["without-source-maps"] === true;
cpSync(join(repo, "apps/web/dist"), join(target, "apps/web/dist"), {
  recursive: true,
  filter: (source) => !(withoutMaps && source.endsWith(".map")),
});

stageBuiltinPlugins(repo, target);

console.log(
  `Staged the ${desktop ? "desktop" : "image"} runtime into ${target} (${packages.size} npm packages bundled)`,
);
execFileSync(
  process.execPath,
  [join(repo, "tooling/release/src/cli.ts"), "check-stage", target, "--core-version", coreVersion],
  { stdio: "inherit" },
);
