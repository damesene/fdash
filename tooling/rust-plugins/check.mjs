// `pnpm test:rust-plugins [plugin...]`: format, lints and tests of the plugins in Rust and their SDK, and the
// tests that run the built components in the core's executable (docs/testing.md "Plugins in Rust"), of those too whose
// JavaScript form still ships. Not part of `pnpm check`, because one of them needs clang.
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { buildDebug } from "../rust/cargo.mjs";
import { clangVariables, findClang } from "./clang.mjs";
import { ALL, cache, here, PLUGINS, repo, TARGET, target, workspace } from "./plugins.mjs";

const SDK = "fdash-plugin-sdk";
const ids = process.argv.length > 2 ? process.argv.slice(2) : Object.keys(PLUGINS);
const unknown = ids.find((id) => !Object.hasOwn(PLUGINS, id));

function run(command, args, cwd, variables = {}) {
  const { status, error } = spawnSync(command, args, {
    cwd,
    stdio: "inherit",
    env: { ...process.env, CARGO_TARGET_DIR: target, ...variables },
  });
  if (status !== 0)
    throw new Error(`${command} ${args.join(" ")} failed${error ? `: ${error.message}` : ""}`);
}

async function check() {
  if (unknown !== undefined) throw new Error(`Unknown plugin ${unknown}: ${Object.keys(PLUGINS).join(", ")}`);
  const warnings = ["--", "-D", "warnings"];
  // From `plugins/`, whose rust-toolchain.toml counts for it too.
  const maker = ["--manifest-path", join(here, "component/Cargo.toml")];
  for (const which of [[], maker]) run("cargo", ["fmt", ...which, "--all", "--check"], workspace);
  run("cargo", ["clippy", ...maker, "--locked", "--quiet", ...warnings], workspace);
  run("cargo", ["test", "--locked", "--quiet", "--package", SDK], workspace);
  run(
    "cargo",
    ["clippy", "--locked", "--quiet", "--target", TARGET, "--package", SDK, ...warnings],
    workspace,
  );
  const all = [...ids, ...ids.map((id) => `${id}-testing`).filter((id) => Object.hasOwn(ALL, id))];
  // Before the lints, because it says what to install where clang is missing.
  run(process.execPath, [join(here, "build-plugins.mjs"), ...all], repo);
  run(process.execPath, [join(here, "build-javascript.mjs"), ...ids], repo);
  for (const id of all) {
    const { folder, crate, c, features } = ALL[id];
    const clang = c === true ? findClang(cache) : undefined;
    const lints = ["clippy", "--locked", "--quiet", "--target", TARGET, "--package", crate];
    if (features !== undefined) lints.push("--features", features);
    // The settings of cargo that a plugin needs lie in its folder.
    run("cargo", [...lints, ...warnings], join(workspace, folder), clang && clangVariables(clang));
  }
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
