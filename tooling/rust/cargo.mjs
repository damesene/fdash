// Calls cargo for the tools, with one answer for a machine that has none.
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const NO_CARGO = `cargo was not found. The core of fdash and some of its plugins are written in Rust, so this needs it:
install Rust (https://rustup.rs) in the version of \`rust-version\` in rust/Cargo.toml or a newer one,
make sure that cargo is in the PATH, and try again.
`;

/**
 * What `cargo --version --verbose` says in the folder `cwd`, whose rust-toolchain.toml counts; undefined, after telling
 * the user how to get it, without cargo.
 */
export function cargoVersion(cwd) {
  const args = ["--version", "--verbose"];
  const result = spawnSync("cargo", args, { cwd, encoding: "utf8", windowsHide: true });
  if (result.status === 0) return result.stdout;
  // rustup is there but not the toolchain: it says so itself.
  process.stderr.write(result.error === undefined ? result.stderr : NO_CARGO);
  return undefined;
}

/**
 * Whether another job of CI has built what is asked for (`.github/actions/core`). Then nothing is built here, also
 * without cargo, and a file that is missing is an error.
 */
export const builtElsewhere = () => process.env.FDASH_BUILT === "1";

/** Whether the file of another job is there; says so when it is not. */
export function isDelivered(file) {
  if (existsSync(file)) return true;
  process.stderr.write(`FDASH_BUILT is set, but ${file} is missing\n`);
  return false;
}

/** The debug build of the core in cargo's own folder. */
export const debugExecutable = (repo) =>
  join(repo, "rust/target/debug", process.platform === "win32" ? "fdash-server.exe" : "fdash-server");

/**
 * Builds the core for development and tests and answers whether that worked; cargo says why not. `options`:
 * `locked` (true unless told) refuses a `Cargo.lock` that does not match, `signal` ends the build.
 */
export async function buildDebug(repo, { locked = true, signal } = {}) {
  if (builtElsewhere()) return isDelivered(debugExecutable(repo));
  if (cargoVersion() === undefined) return false;
  const args = ["build", ...(locked ? ["--locked"] : []), "--package", "fdash-server"];
  const cargo = spawn("cargo", args, { cwd: join(repo, "rust"), stdio: "inherit", windowsHide: true });
  const end = () => cargo.kill();
  signal?.addEventListener("abort", end, { once: true });
  try {
    const [code] = await once(cargo, "exit");
    return code === 0;
  } finally {
    signal?.removeEventListener("abort", end);
  }
}

// `node tooling/rust/cargo.mjs`: the build alone, for the commands that need the executable.
if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  process.exitCode = (await buildDebug(fileURLToPath(new URL("../..", import.meta.url)))) ? 0 : 1;
