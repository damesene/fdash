// Builds, stages and packages the desktop app exactly as the release workflow does
// (`.github/workflows/release.yml`, job desktop-build, runs this script; docs/releasing.md
// "Desktop line"), so a local package has the size and content of the released one:
//
// 1. `pnpm build` with `VITE_FDASH_BUILD` = the root version (the core the app embeds);
// 2. with `--rust-core`, the release build of the Rust core (tooling/rust/stage-core.mjs) in place of the
//    Node core; the name of the files says so;
// 3. `stage-desktop.mjs` into apps/desktop/stage (bundled runtime files outside app.asar);
// 4. electron-builder with the given targets, unsigned, into apps/desktop/release;
// 5. the AppImage against its size budget, when one was built.
//
// Run from the repo root after `pnpm install`: `pnpm --filter @fdash-app/desktop package:local -- --linux AppImage deb`.
//
// Usage: node tooling/desktop/package-desktop.mjs [--skip-build] [--rust-core] <electron-builder targets>...
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { emptyOutputFolder } from "../release/src/output-folder.ts";
import { stageRustCore } from "../rust/stage-core.mjs";

/**
 * The AppImage's budget in bytes, about 14 % over the measured size: 149 MB with the Node core on 2026-12-23
 * (Electron, the core, the built-in plugins with wasm-vips), 190 MB with the Rust core on 2026-12-24, of which 49 MB
 * are the Node for plugins (ADR-0041). A dependency tree that slips back in is caught earlier, by the
 * staging's `check-stage`.
 */
const appImageBudget = (withRustCore) => (withRustCore ? 217 : 170) * 1024 * 1024;

const args = process.argv.slice(2);
const skipBuild = args.includes("--skip-build");
const withRustCore = args.includes("--rust-core");
const targets = args.filter((arg) => !["--skip-build", "--rust-core", "--"].includes(arg));
if (!existsSync("pnpm-workspace.yaml")) {
  console.error("Run from the repository root.");
  process.exit(2);
}
const coreVersion = JSON.parse(readFileSync("package.json", "utf8")).version;

/**
 * Runs a command. pnpm is a .cmd on Windows and needs the shell there; Node never goes through it,
 * since the shell would split its path at a space (`C:\Program Files\...`).
 */
function run(command, commandArgs, options = {}) {
  console.log(`> ${command} ${commandArgs.join(" ")}`);
  const shell = process.platform === "win32" && command === "pnpm";
  execFileSync(command, commandArgs, { stdio: "inherit", shell, ...options });
}

if (!skipBuild) run("pnpm", ["build"], { env: { ...process.env, VITE_FDASH_BUILD: coreVersion } });
const core = withRustCore ? ["--rust-core", await stageRustCore(resolve("."))] : [];
run(process.execPath, ["tooling/desktop/stage-desktop.mjs", "apps/desktop/stage", ...core]);
const release = await emptyOutputFolder("apps/desktop/release", resolve("."));
run(
  "pnpm",
  ["exec", "electron-builder", "--config", "electron-builder.config.cjs", "--publish", "never", ...targets],
  { cwd: "apps/desktop", env: { ...process.env, CSC_IDENTITY_AUTO_DISCOVERY: "false" } },
);

const budget = appImageBudget(withRustCore);
for (const name of readdirSync(release).filter((file) => file.endsWith(".AppImage"))) {
  const size = statSync(join(release, name)).size;
  const megabytes = (bytes) => `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  console.log(`${name}: ${megabytes(size)} (budget ${megabytes(budget)})`);
  if (size > budget) {
    console.error(`${name} is over its size budget (docs/releasing.md "Desktop line")`);
    process.exit(1);
  }
}
