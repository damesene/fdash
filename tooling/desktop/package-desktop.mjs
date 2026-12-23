// Builds, stages and packages the desktop app exactly as the release workflow does
// (`.github/workflows/release.yml`, job desktop-build, runs this script; docs/releasing.md
// "Desktop line"), so a local package has the size and content of the released one:
//
// 1. `pnpm build` with `VITE_FDASH_BUILD` = the root version (the core the app embeds);
// 2. a fresh production install filtered to the desktop app, the worker and the plugin host;
// 3. `stage-desktop.mjs` into apps/desktop/stage (runtime files outside app.asar);
// 4. the full install again (electron-builder and the dev tools);
// 5. electron-builder with the given targets, unsigned, into apps/desktop/release;
// 6. the AppImage against its size budget, when one was built.
//
// Step 2 replaces every node_modules folder; step 4 restores them. Run from the repo root after
// `pnpm install`: `pnpm --filter @fdash-app/desktop package:local -- --linux AppImage deb`.
//
// Usage: node tooling/desktop/package-desktop.mjs [--skip-build] <electron-builder targets>...
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";

/**
 * The AppImage's budget in bytes: 149 MB when measured on 2026-12-23 (Electron, the core, the
 * built-in plugins with wasm-vips). An unfiltered staging is about 400 MB, so this catches it.
 */
const APPIMAGE_BUDGET = 170 * 1024 * 1024;
/** Folders whose children may hold a node_modules folder of a workspace package. */
const WORKSPACE_PARENTS = ["apps", "packages", "plugins", "tooling", "templates"];
const PRODUCTION_FILTERS = ["@fdash-app/desktop...", "@fdash-app/worker...", "@fdash-app/plugin-host..."];

const args = process.argv.slice(2);
const skipBuild = args.includes("--skip-build");
const targets = args.filter((arg) => arg !== "--skip-build" && arg !== "--");
if (!existsSync("pnpm-workspace.yaml")) {
  console.error("Run from the repository root.");
  process.exit(2);
}
const coreVersion = JSON.parse(readFileSync("package.json", "utf8")).version;

/** Runs a command, through the shell on Windows (pnpm is a .cmd there). */
function run(command, commandArgs, options = {}) {
  console.log(`> ${command} ${commandArgs.join(" ")}`);
  execFileSync(command, commandArgs, { stdio: "inherit", shell: process.platform === "win32", ...options });
}

function removeNodeModules() {
  const folders = ["node_modules", "e2e/node_modules"];
  for (const parent of WORKSPACE_PARENTS) {
    if (!existsSync(parent)) continue;
    for (const name of readdirSync(parent)) folders.push(join(parent, name, "node_modules"));
  }
  folders.push("templates/plugin/node_modules");
  for (const folder of folders) rmSync(folder, { recursive: true, force: true });
}

if (!skipBuild) run("pnpm", ["build"], { env: { ...process.env, VITE_FDASH_BUILD: coreVersion } });
removeNodeModules();
run(
  "pnpm",
  [
    "install",
    "--frozen-lockfile",
    "--prod",
    "--offline",
    "--ignore-scripts",
    ...PRODUCTION_FILTERS.map((filter) => `--filter=${filter}`),
  ],
  { env: { ...process.env, CI: "true" } },
);
run(process.execPath, ["tooling/desktop/stage-desktop.mjs", "apps/desktop/stage"]);
run("pnpm", ["install", "--frozen-lockfile", "--prefer-offline"]);
rmSync("apps/desktop/release", { recursive: true, force: true });
run(
  "pnpm",
  ["exec", "electron-builder", "--config", "electron-builder.config.cjs", "--publish", "never", ...targets],
  { cwd: "apps/desktop", env: { ...process.env, CSC_IDENTITY_AUTO_DISCOVERY: "false" } },
);

const release = "apps/desktop/release";
for (const name of readdirSync(release).filter((file) => file.endsWith(".AppImage"))) {
  const size = statSync(join(release, name)).size;
  const megabytes = (bytes) => `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  console.log(`${name}: ${megabytes(size)} (budget ${megabytes(APPIMAGE_BUDGET)})`);
  if (size > APPIMAGE_BUDGET) {
    console.error(`${name} is over its size budget: was the runtime staged from a full install?`);
    process.exit(1);
  }
}
