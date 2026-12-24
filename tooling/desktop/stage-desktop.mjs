// Stages the desktop app for electron-builder (docs/releasing.md "Desktop line"), from the repo
// root after `VITE_FDASH_BUILD=<root version> pnpm build`:
//
// - `<out>/core`: the desktop runtime (`tooling/docker/stage-runtime.mjs --desktop`), shipped outside
//   app.asar as `resources/core`;
// - `<out>/app`: what goes into app.asar, the bootstrap entry and a package.json without
//   dependencies (electron-builder collects none);
// - `<out>/node`, with the Rust core only: the Node that runs plugins (stage-node.mjs), shipped as
//   `resources/node`. The Node core and its plugins run on Electron's.
//
// `--rust-core <folder>` stages the app with the Rust core in that folder (tooling/rust/stage-core.mjs)
// instead of the Node core (docs/architecture/desktop.md "Which core").
//
// Usage: node tooling/desktop/stage-desktop.mjs <out folder> [--rust-core <folder>]
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { emptyOutputFolder } from "../release/src/output-folder.ts";
import { stageNode } from "./stage-node.mjs";

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: { "rust-core": { type: "string" } },
});
const rustCore = values["rust-core"];
if (positionals.length !== 1) {
  console.error("Usage: node tooling/desktop/stage-desktop.mjs <out folder> [--rust-core <folder>]");
  process.exit(2);
}
const desktop = JSON.parse(readFileSync("apps/desktop/package.json", "utf8"));
// The packaged core reports the root package.json version (apps/desktop main.ts `coreVersion`), so
// the web bundle must have been built as it (`VITE_FDASH_BUILD`); the staging check fails otherwise.
const coreVersion = JSON.parse(readFileSync("package.json", "utf8")).version;

const out = await emptyOutputFolder(positionals[0], resolve("."));
execFileSync(
  process.execPath,
  [
    "tooling/docker/stage-runtime.mjs",
    join(out, "core"),
    "--desktop",
    "--without-source-maps",
    "--core-version",
    coreVersion,
  ].concat(rustCore === undefined ? [] : ["--rust-core", rustCore]),
  { stdio: "inherit" },
);
if (rustCore !== undefined) await stageNode(resolve("."), join(out, "node"));
mkdirSync(join(out, "app"), { recursive: true });
copyFileSync("apps/desktop/packaging/bootstrap.cjs", join(out, "app", "bootstrap.cjs"));
writeFileSync(
  join(out, "app", "package.json"),
  `${JSON.stringify(
    {
      name: "fdash-desktop",
      productName: "fdash",
      version: desktop.version,
      description: desktop.description,
      license: desktop.license,
      author: desktop.author,
      homepage: desktop.homepage,
      main: "bootstrap.cjs",
      // The window class on Linux, so desktops link the window to the installed entry.
      desktopName: "fdash.desktop",
    },
    null,
    2,
  )}\n`,
);
console.log(`Staged the desktop app into ${out}`);
