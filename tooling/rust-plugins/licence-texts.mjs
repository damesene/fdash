// The licence texts of the crates in every plugin that ships in Rust: `plugins/<id>/dist/licenses/rust-crates.md`.
// Only what ships needs them, so the builds of the image (Dockerfile stage `plugins-build`) and of the desktop
// app (tooling/desktop/stage-desktop.mjs) call this, not the build of the plugins.
import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { cargoAbout } from "../rust/cargo-about.mjs";
import { PLUGINS, repo, shipped, workspace } from "./plugins.mjs";

export function writeLicenceTexts() {
  for (const id of shipped()) {
    const folder = join(workspace, id, "dist/licenses");
    mkdirSync(folder, { recursive: true });
    cargoAbout(repo, "plugins", `${PLUGINS[id].folder}/Cargo.toml`, join(folder, "rust-crates.md"));
  }
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  writeLicenceTexts();
