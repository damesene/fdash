// What the scripts that run cargo as a step of a check share: they run a list of commands, and answer at
// once while no input changed since they last passed, so work on TypeScript does not wait for Rust. Without
// cargo they fail: the core of fdash is written in Rust, and a check that skips it proves nothing.
//
// `--always` (CI): the last pass is ignored.
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { unlessPassed } from "../check/unless-passed.mjs";
import { cargoVersion } from "./cargo.mjs";

const workspace = join(fileURLToPath(new URL("../..", import.meta.url)), "rust");

/** The Node code that Rust tests start: the plugin host and the other ends of the core's links. */
const NODE_INPUTS = [
  "tooling/wasm-test-plugin/plugin.wasm",
  "apps/plugin-host/src",
  "apps/desktop/src/main",
  "apps/desktop/src/shared",
  "packages/contracts/src",
  ":(exclude)*.test.ts",
];

/** The exit code of the first command that fails, 0 when all pass. */
function runAll(commands) {
  for (const args of commands) {
    const begin = Date.now();
    const { status, error } = spawnSync("cargo", args, { cwd: workspace, stdio: "inherit" });
    if (status !== 0) {
      process.stderr.write(`cargo ${args[0]} failed${error === undefined ? "" : `: ${error.message}`}\n`);
      return status ?? 1;
    }
    process.stdout.write(`cargo ${args[0]} passed in ${((Date.now() - begin) / 1000).toFixed(1)} s\n`);
  }
  return 0;
}

/** Runs cargo with each of `commands` and sets the exit code of this process. `name` tells the checks apart. */
export async function runCargo(name, commands) {
  process.exitCode =
    cargoVersion() === undefined
      ? 1
      : await unlessPassed({
          name,
          paths: ["rust", "tooling/rust", ...NODE_INPUTS],
          always: process.argv.includes("--always"),
          run: () => runAll(commands),
        });
}
