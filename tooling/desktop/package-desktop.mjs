// Builds, stages and packages the desktop app exactly as the release workflow does
// (`.github/workflows/release.yml`, job desktop-build, runs this script; docs/releasing.md
// "Desktop line"), so a local package has the size and content of the released one:
//
// 1. what `pnpm build` does, with `VITE_FDASH_BUILD` = the root version (the core the app embeds) and into an
//    empty `apps/web/dist`: Turbo puts a cached build beside the files of an older one, which would ship too;
// 2. `stage-desktop.mjs` into apps/desktop/stage: the release build of the core and the bundled runtime
//    files outside app.asar;
// 3. electron-builder with the given targets, unsigned, into apps/desktop/release;
// 4. every package against its size budget.
//
// Run from the repo root after `pnpm install`: `pnpm --filter @fdash-app/desktop package:local -- --linux AppImage deb`.
//
// Usage: node tooling/desktop/package-desktop.mjs [--skip-build] <electron-builder targets>...
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import { emptyOutputFolder } from "../release/src/output-folder.ts";

/**
 * The budgets of the packages in MB of 1,000,000 bytes, about 10 % over the sizes measured on 2026-12-24
 * (docs/releasing.md "Sizes"). A dependency tree that slips back in is caught earlier, by the staging's `check-stage`.
 */
const BUDGETS_MB = { ".AppImage": 220, ".deb": 172, ".exe": 183, ".7z": 153 };

const args = process.argv.slice(2);
const skipBuild = args.includes("--skip-build");
const targets = args.filter((arg) => !["--skip-build", "--"].includes(arg));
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

if (!skipBuild) {
  // Before the emptying: it leaves its notes in the web build's folder.
  run("pnpm", ["exec", "tsc", "-b"]);
  await emptyOutputFolder("apps/web/dist", resolve("."));
  run("pnpm", ["exec", "turbo", "run", "build"], { env: { ...process.env, VITE_FDASH_BUILD: coreVersion } });
}
run(process.execPath, ["tooling/desktop/stage-desktop.mjs", "apps/desktop/stage"]);
const release = await emptyOutputFolder("apps/desktop/release", resolve("."));
run(
  "pnpm",
  ["exec", "electron-builder", "--config", "electron-builder.config.cjs", "--publish", "never", ...targets],
  { cwd: "apps/desktop", env: { ...process.env, CSC_IDENTITY_AUTO_DISCOVERY: "false" } },
);

const packages = readdirSync(release).filter((name) => Object.hasOwn(BUDGETS_MB, extname(name)));
for (const name of packages) {
  const megabytes = statSync(join(release, name)).size / 1_000_000;
  const budget = BUDGETS_MB[extname(name)];
  console.log(`${name}: ${megabytes.toFixed(1)} MB (budget ${budget} MB)`);
  if (megabytes > budget) {
    console.error(`${name} is over its size budget (docs/releasing.md "Sizes")`);
    process.exitCode = 1;
  }
}
