// `pnpm check:conformance` and the step `conformance` of `pnpm check`: the conformance suite against the debug
// build of the core, the only step that starts a whole server. Without a change of what the server is made of
// it answers at once. The plugin made from the template takes minutes and runs in CI only, as do the cases
// with bad disks and killed processes (docs/testing.md "Conformance suite").
import { spawnSync } from "node:child_process";
import { unlessPassed } from "./unless-passed.mjs";

const INPUTS = [
  ...["rust", "apps/plugin-host", "packages/contracts", "packages/fdash-plugin-sdk", "packages/plugin-sdk"],
  ...["plugins", "pnpm-lock.yaml", "vitest.config.ts", "vitest.conformance.config.ts"],
  ...["tooling/bench/src", "tooling/check", "tooling/conformance", "tooling/dev", "tooling/docker"],
  ...["tooling/release/src", "tooling/rust", "tooling/rust-plugins", "tooling/wasm-test-plugin"],
];
const CLI = "tooling/conformance/src/cli.ts";
const WITHOUT_TEMPLATE = ["--", "--exclude", "**/plugin-package.conformance.ts"];

process.exitCode = await unlessPassed({
  name: "conformance",
  paths: INPUTS,
  run: () => {
    const args = ["--conditions=@fdash-app/source", CLI, ...WITHOUT_TEMPLATE];
    return spawnSync(process.execPath, args, { stdio: "inherit" }).status ?? 1;
  },
});
