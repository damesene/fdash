// Stages the desktop app for electron-builder (docs/releasing.md "Desktop line"), from the repo
// root after `VITE_FDASH_BUILD=<root version> pnpm build` and a production install filtered to the desktop app
// (`pnpm install --prod --frozen-lockfile --filter @fdash-app/desktop...`):
//
// - `<out>/core`: the runtime files of the image (`tooling/docker/stage-runtime.mjs`) plus the
//   desktop app, shipped outside app.asar as `resources/core`;
// - `<out>/app`: what goes into app.asar, the bootstrap entry and a package.json without
//   dependencies (electron-builder collects none).
//
// Usage: node tooling/desktop/stage-desktop.mjs <out folder>
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const out = resolve(process.argv[2] ?? "");
if (process.argv[2] === undefined || out === resolve(".")) {
  console.error("Usage: node tooling/desktop/stage-desktop.mjs <out folder>");
  process.exit(2);
}
const desktop = JSON.parse(readFileSync("apps/desktop/package.json", "utf8"));
// The packaged core reports the root package.json version (apps/desktop main.ts `coreVersion`), so
// the web bundle must have been built as it (`VITE_FDASH_BUILD`); the staging check fails otherwise.
const coreVersion = JSON.parse(readFileSync("package.json", "utf8")).version;

rmSync(out, { recursive: true, force: true });
execFileSync(
  process.execPath,
  [
    "tooling/docker/stage-runtime.mjs",
    join(out, "core"),
    "--with",
    "apps/desktop",
    "--core-version",
    coreVersion,
  ],
  { stdio: "inherit" },
);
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
