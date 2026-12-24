// The licence texts of the crates in something that ships, collected by cargo-about. It is installed into
// `.test-tmp/cargo-about` of the repository, unless this version is in the PATH.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";

/** The version in the Dockerfile too (tooling/release/src/rust-licences.test.ts). */
const CARGO_ABOUT = "cargo-about@0.9.3";

function executable(repo) {
  const installed = spawnSync("cargo-about", ["--version"], { encoding: "utf8" });
  if (installed.status === 0 && installed.stdout.trim().replace(" ", "@") === CARGO_ABOUT)
    return "cargo-about";
  const tools = join(repo, ".test-tmp/cargo-about");
  const about = join(tools, "bin", process.platform === "win32" ? "cargo-about.exe" : "cargo-about");
  if (!existsSync(about)) {
    const args = ["install", "--locked", "--root", tools, "--features", "cli", CARGO_ABOUT];
    execFileSync("cargo", args, { stdio: "inherit" });
  }
  return about;
}

/**
 * Writes the texts for the crate of `manifest` into `output`, by `about.toml` and `about.hbs` of its workspace.
 * A crate under a licence that is not accepted there fails.
 */
export function cargoAbout(repo, workspace, manifest, output) {
  const args = ["generate", "--locked", "--fail", "--manifest-path", manifest, "--output-file", output];
  execFileSync(executable(repo), [...args, "about.hbs"], { cwd: join(repo, workspace), stdio: "inherit" });
}
