// `pnpm test:rust-plugins [plugin...]`: format, lints and tests of the plugins in Rust and their SDK, and the
// tests that run the built components in the core's executable (docs/testing.md "Plugins in Rust"). Not part of
// `pnpm check`, because one of them needs clang.
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { buildDebug } from "../rust/cargo.mjs";
import { ALL, here, PLUGINS, repo, shipped, TARGET, target, workspace } from "./plugins.mjs";

const SDK = "fdash-plugin-sdk";
const ids = process.argv.length > 2 ? process.argv.slice(2) : shipped();
const unknown = ids.find((id) => !Object.hasOwn(PLUGINS, id));

function run(command, args, cwd) {
  const { status, error } = spawnSync(command, args, {
    cwd,
    stdio: "inherit",
    env: { ...process.env, CARGO_TARGET_DIR: target },
  });
  if (status !== 0)
    throw new Error(`${command} ${args.join(" ")} failed${error ? `: ${error.message}` : ""}`);
}

async function check() {
  if (unknown !== undefined) throw new Error(`Unknown plugin ${unknown}: ${Object.keys(PLUGINS).join(", ")}`);
  const warnings = ["--", "-D", "warnings"];
  for (const cwd of [workspace, join(here, "component")]) run("cargo", ["fmt", "--all", "--check"], cwd);
  run("cargo", ["clippy", "--locked", "--quiet", ...warnings], join(here, "component"));
  run("cargo", ["test", "--locked", "--quiet", "--package", SDK], workspace);
  run(
    "cargo",
    ["clippy", "--locked", "--quiet", "--target", TARGET, "--package", SDK, ...warnings],
    workspace,
  );
  for (const id of ids) {
    const { folder, crate } = ALL[id];
    const lints = ["clippy", "--locked", "--quiet", "--target", TARGET, "--package", crate, ...warnings];
    // The settings of cargo that a plugin needs lie in its folder.
    run("cargo", lints, join(workspace, folder));
  }
  run(process.execPath, [join(here, "build-plugins.mjs"), ...ids], repo);
  if (!(await buildDebug(repo))) throw new Error("The core was not built");
  const vitest = join(repo, "node_modules/vitest/vitest.mjs");
  run(process.execPath, [vitest, "run", "--config", "vitest.rust-plugins.config.ts"], repo);
}

try {
  await check();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
