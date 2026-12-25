// `pnpm check:rust` and the step `rust` of `pnpm check`: format, lints and tests of the Rust workspace
// (AGENTS.md "Rust core"). It answers at once while no input changed (`run-cargo.mjs`).
import { runCargo } from "./run-cargo.mjs";

const COMMANDS = [
  ["fmt", "--all", "--check"],
  ["clippy", "--workspace", "--all-targets", "--locked", "--quiet", "--", "-D", "warnings"],
  ["test", "--workspace", "--locked", "--quiet"],
  // The worker of the disk tests (docs/testing.md): no other command compiles its feature.
  [
    ...["clippy", "--package", "fdash-server", "--package", "fdash-adapters", "--all-targets"],
    ...["--features", "fdash-server/disk-faults", "--locked", "--quiet", "--", "-D", "warnings"],
  ],
  [
    "test",
    "--package",
    "fdash-adapters",
    "--lib",
    "--features",
    "disk-faults",
    "--locked",
    "--quiet",
    "vfs::",
  ],
  // Alone it has only its own features of tokio (`sync`): `tokio::spawn` or `tokio::fs` fails here.
  ["check", "--package", "fdash-application", "--locked", "--quiet"],
];

runCargo("fdash-rust-check", COMMANDS);
