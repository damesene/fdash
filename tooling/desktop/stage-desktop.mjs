// Stages the desktop app for electron-builder (docs/releasing.md "Desktop line"), from the repo
// root after `VITE_FDASH_BUILD=<root version> pnpm build`:
//
// - `<out>/core`: the desktop runtime (`tooling/docker/stage-runtime.mjs --desktop`), shipped outside
//   app.asar as `resources/core`;
// - `<out>/app`: what goes into app.asar, the bootstrap entry and a package.json without
//   dependencies (electron-builder collects none);
// - `<out>/node`: the Node that runs plugins in JavaScript (stage-node.mjs), shipped as `resources/node`.
//
// It makes the release build of the core (tooling/rust/stage-core.mjs) and the licence texts of the plugins in Rust
// (tooling/rust-plugins/licence-texts.mjs) first.
//
// Usage: node tooling/desktop/stage-desktop.mjs <out folder>
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { emptyOutputFolder } from "../release/src/output-folder.ts";
import { stageRustCore } from "../rust/stage-core.mjs";
import { writeLicenceTexts } from "../rust-plugins/licence-texts.mjs";
import { stageNode } from "./stage-node.mjs";

const [target, ...others] = process.argv.slice(2);
if (target === undefined || target.startsWith("-") || others.length > 0) {
  console.error("Usage: node tooling/desktop/stage-desktop.mjs <out folder>");
  process.exit(2);
}
const desktop = JSON.parse(readFileSync("apps/desktop/package.json", "utf8"));
// The packaged core reports the root package.json version (apps/desktop main.ts `coreVersion`), so
// the web bundle must have been built as it (`VITE_FDASH_BUILD`); the staging check fails otherwise.
const coreVersion = JSON.parse(readFileSync("package.json", "utf8")).version;

const rustCore = await stageRustCore(resolve("."));
writeLicenceTexts();
const out = await emptyOutputFolder(target, resolve("."));
execFileSync(
  process.execPath,
  [
    "tooling/docker/stage-runtime.mjs",
    join(out, "core"),
    "--desktop",
    "--without-source-maps",
    "--core-version",
    coreVersion,
    "--rust-core",
    rustCore,
  ],
  { stdio: "inherit" },
);
await stageNode(resolve("."), join(out, "node"));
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
