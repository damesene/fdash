// The licence texts of every plugin that ships in Rust, in `plugins/<id>/dist/licenses`: of its crates
// (`rust-crates.md`) and those of its folder `licenses`, for what is no crate or ships no text.
// Only what ships needs them, so the builds of the image (Dockerfile stage `plugins-build`) and of the desktop
// app (tooling/desktop/stage-desktop.mjs) call this, not the build of the plugins.
import { cpSync, existsSync, mkdirSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { cargoAbout } from "../rust/cargo-about.mjs";
import { PLUGINS, repo, workspace } from "./plugins.mjs";

export function writeLicenceTexts() {
  for (const id of Object.keys(PLUGINS)) {
    const folder = join(workspace, id, "dist/licenses");
    rmSync(folder, { recursive: true, force: true });
    mkdirSync(folder, { recursive: true });
    const own = join(workspace, id, "licenses");
    if (existsSync(own)) cpSync(own, folder, { recursive: true });
    cargoAbout(repo, "plugins", `${PLUGINS[id].folder}/Cargo.toml`, join(folder, "rust-crates.md"));
  }
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  writeLicenceTexts();
