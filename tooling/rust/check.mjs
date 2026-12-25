// `pnpm check:rust` and the step `rust` of `pnpm check`: format, lints and tests of the Rust workspace
// (AGENTS.md "Rust core"). It answers at once while no input changed (`run-cargo.mjs`).
//
// `--part lints` or `--part tests` (CI): only these commands. Neither uses what the other one compiles, so side by
// side they build nothing twice.
import { parseArgs } from "node:util";
import { runCargo } from "./run-cargo.mjs";

const LINTS = [
  ["fmt", "--all", "--check"],
  ["clippy", "--workspace", "--all-targets", "--locked", "--quiet", "--", "-D", "warnings"],
  // The worker of the disk tests (docs/testing.md): no other command compiles its feature.
  [
    ...["clippy", "--package", "fdash-server", "--package", "fdash-adapters", "--all-targets"],
    ...["--features", "fdash-server/disk-faults", "--locked", "--quiet", "--", "-D", "warnings"],
  ],
  // Alone it has only its own features of tokio (`sync`): `tokio::spawn` or `tokio::fs` fails here.
  ["check", "--package", "fdash-application", "--locked", "--quiet"],
];
const TESTS = [
  ["test", "--workspace", "--locked", "--quiet"],
  [
    ...["test", "--package", "fdash-adapters", "--lib", "--features", "disk-faults"],
    ...["--locked", "--quiet", "vfs::"],
  ],
];
const PARTS = { lints: LINTS, tests: TESTS };

const { values } = parseArgs({ options: { part: { type: "string" }, always: { type: "boolean" } } });
if (values.part === undefined) await runCargo("rust", [...LINTS, ...TESTS]);
else if (Object.hasOwn(PARTS, values.part)) await runCargo(`rust-${values.part}`, PARTS[values.part]);
else throw new Error(`--part is one of ${Object.keys(PARTS).join(", ")}`);
