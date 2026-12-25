// What the image and the desktop app ship of the Rust core, for `stage-runtime.mjs --rust-core <folder>`: the release
// executable (build-release.mjs), the licence texts of its crates (cargo-about with rust/about.toml) and those
// of Rust's own library. The image builds the same in the Dockerfile stage `rust-build`, where there is no Node.
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync } from "node:fs";
import { basename, join } from "node:path";
import { emptyOutputFolder } from "../release/src/output-folder.ts";
import { buildRelease } from "./build-release.mjs";
import { cargoAbout } from "./cargo-about.mjs";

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

  cargoAbout(repo, "rust", "crates/server/Cargo.toml", join(out, "THIRD-PARTY-LICENSES-RUST.md"));
  const sysroot = run("rustc", ["--print", "sysroot"], "pipe").trim();
  mkdirSync(join(out, "licenses"));
  copyFileSync(
    join(sysroot, "share/doc/rust/COPYRIGHT-library.html"),
    join(out, "licenses/rust-standard-library.html"),
  );
  return out;
}
