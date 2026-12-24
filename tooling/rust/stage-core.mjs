// What the image and the desktop app ship of the Rust core, for `stage-runtime.mjs --rust-core <folder>`: the release
// executable (build-release.mjs), the licence texts of its crates (cargo-about with rust/about.toml) and those
// of Rust's own library. The image builds the same in the Dockerfile stage `rust-build`, where there is no Node.
//
// cargo-about is installed into `.test-tmp/cargo-about` of the repository when it is not there yet.
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync } from "node:fs";
import { basename, join } from "node:path";
import { emptyOutputFolder } from "../release/src/output-folder.ts";
import { buildRelease } from "./build-release.mjs";

/** The version in the Dockerfile too (tooling/release/src/rust-licences.test.ts). */
const CARGO_ABOUT = "cargo-about@0.9.3";

/** Fills `.test-tmp/rust-core` and answers its path. */
export async function stageRustCore(repo) {
  const run = (command, args, output = "inherit") =>
    execFileSync(command, args, {
      cwd: join(repo, "rust"),
      stdio: ["ignore", output, "inherit"],
      encoding: "utf8",
    });
  const executable = await buildRelease(repo);
  const out = await emptyOutputFolder(join(repo, ".test-tmp/rust-core"), repo);
  copyFileSync(executable, join(out, basename(executable)));

  const tools = join(repo, ".test-tmp/cargo-about");
  const about = join(tools, "bin", process.platform === "win32" ? "cargo-about.exe" : "cargo-about");
  if (!existsSync(about)) {
    run("cargo", ["install", "--locked", "--root", tools, "--features", "cli", CARGO_ABOUT]);
  }
  const texts = join(out, "THIRD-PARTY-LICENSES-RUST.md");
  const manifest = "crates/server/Cargo.toml";
  run(about, [
    "generate",
    "--locked",
    "--fail",
    "--manifest-path",
    manifest,
    "--output-file",
    texts,
    "about.hbs",
  ]);
  const sysroot = run("rustc", ["--print", "sysroot"], "pipe").trim();
  mkdirSync(join(out, "licenses"));
  copyFileSync(
    join(sysroot, "share/doc/rust/COPYRIGHT-library.html"),
    join(out, "licenses/rust-standard-library.html"),
  );
  return out;
}
