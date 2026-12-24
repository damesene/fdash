// `pnpm check:rust` and the step `rust` of `pnpm check`: format, lints and tests of the Rust workspace
// (AGENTS.md "Rust core"). A pass stores a hash of everything the result depends on, so a run with the
// same inputs answers at once and work on TypeScript does not wait for Rust. Without cargo it fails:
// the core of fdash is written in Rust, and a check that skips it proves nothing.
//
// `--always` (CI): the stored hash is ignored.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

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
    "disk_faults",
  ],
  // Alone it has only its own features of tokio (`sync`): `tokio::spawn` or `tokio::fs` fails here.
  ["check", "--package", "fdash-application", "--locked", "--quiet"],
];

const NO_CARGO = `cargo was not found, so the Rust core cannot be checked.
Install Rust (https://rustup.rs) in the version of \`rust-version\` in rust/Cargo.toml or a newer one,
make sure that cargo is in the PATH, and run the check again.
`;

const root = fileURLToPath(new URL("../..", import.meta.url));
const workspace = join(root, "rust");
const passFile = join(root, "node_modules", ".cache", "fdash-rust-check", process.platform);
const always = process.argv.includes("--always");

function cargoVersion() {
  const result = spawnSync("cargo", ["--version", "--verbose"], { cwd: workspace, encoding: "utf8" });
  return result.status === 0 ? result.stdout : undefined;
}

/** Every file of the workspace that git would commit, new ones included, and this script. */
function inputFiles() {
  const args = ["ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", "rust", "tooling/rust"];
  const result = spawnSync("git", args, { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  return result.status === 0 ? result.stdout.split("\0").filter((name) => name !== "") : undefined;
}

/** A hash of the toolchain and the inputs; undefined when they cannot be listed (no git). */
function inputHash(version) {
  const files = inputFiles();
  if (files === undefined) return undefined;
  const hash = createHash("sha256").update(version);
  for (const name of [...new Set(files)].sort()) {
    hash.update(`\0${name}\0`);
    // A deleted file is still listed until the deletion is staged.
    hash.update(readOptional(join(root, name)) ?? "deleted");
  }
  return hash.digest("hex");
}

function readOptional(path) {
  try {
    return readFileSync(path);
  } catch (error) {
    if (error.code === "ENOENT") return undefined;
    throw error;
  }
}

/** The exit code of the first command that fails, 0 when all pass. */
function runAll() {
  for (const args of COMMANDS) {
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

function main() {
  const version = cargoVersion();
  if (version === undefined) {
    process.stderr.write(NO_CARGO);
    return 1;
  }
  const hash = inputHash(version);
  if (!always && hash !== undefined && readOptional(passFile)?.toString("utf8") === hash) {
    process.stdout.write("Rust inputs are the same as in the last pass\n");
    return 0;
  }
  const code = runAll();
  // The inputs as they were when the run began: a change during it is checked by the next run.
  if (code === 0 && hash !== undefined) {
    mkdirSync(dirname(passFile), { recursive: true });
    writeFileSync(passFile, hash);
  }
  return code;
}

process.exitCode = main();
