// electron-builder configuration of the desktop app (docs/releasing.md "Desktop line"). Run
// `pnpm --filter @fdash-app/desktop package` after `tooling/desktop/stage-desktop.mjs` staged `stage/`.
// Not signed with a certificate for now (no auto-update, no Developer ID or Authenticode signing in
// desktop-v0.1.0); macOS builds are ad-hoc signed.
const { cpSync, existsSync, readFileSync } = require("node:fs");
const { join } = require("node:path");

const root = join(__dirname, "..", "..");
const coreVersion = JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version;
const electronVersion = JSON.parse(readFileSync(join(__dirname, "package.json"), "utf8")).devDependencies
  .electron;
const stagedManifest = join(__dirname, "stage", "core", "package.json");
/** The core that was staged; undefined without a staged tree, where tools still load this file (Knip). */
const stagedCore = existsSync(stagedManifest)
  ? JSON.parse(readFileSync(stagedManifest, "utf8")).desktopCore
  : undefined;
/** The Node core is the released one, so only another is named. */
const coreName = stagedCore === "node" ? coreVersion : `${coreVersion}-${stagedCore ?? "unstaged"}`;

/** @type {import("electron-builder").Configuration} */
module.exports = {
  appId: "io.github.fdash-app.fdash",
  productName: "fdash",
  electronVersion,
  directories: { app: "stage/app", output: "release" },
  // `${version}` is the desktop app's version (its release line); the core's is named too.
  // Built on each OS for its own architecture: Node's names (x64, arm64), where electron-builder's
  // `${arch}` would say x86_64 or amd64 depending on the target.
  artifactName: `fdash-desktop-\${version}-core-${coreName}-\${os}-${process.arch}.\${ext}`,
  // app.asar holds the bootstrap alone: no dependencies are collected into it.
  files: ["bootstrap.cjs", "package.json", "!**/node_modules/**"],
  beforePack: () => {
    if (stagedCore === undefined) {
      throw new Error(`${stagedManifest} names no core: run tooling/desktop/stage-desktop.mjs first`);
    }
  },
  // The app, its core and the built-in plugins as real files in `resources/core` (ADR-0006):
  // workers and plugin hosts are forked from them under the Node permission model, which grants
  // real paths. A few hundred plain files (tooling/docker/stage-runtime.mjs), without links. Beside them, for
  // the Rust core, the Node that runs plugins, in `resources/node` (tooling/desktop/stage-node.mjs).
  afterPack: async (context) => {
    const resources = context.packager.getResourcesDir(context.appOutDir);
    for (const part of stagedCore === "node" ? ["core"] : ["core", "node"]) {
      cpSync(join(__dirname, "stage", part), join(resources, part), { recursive: true });
    }
  },
  // The app's executable is no Node for anybody who can start it (ADR-0041). The Node core still runs its workers and
  // plugins that way, so its package keeps Electron's defaults until it goes. `enableNodeCliInspectArguments` stays
  // on: the end-to-end tests drive the packaged app through it, and only who starts the app can give it.
  electronFuses:
    stagedCore === "node" ? null : { runAsNode: false, enableNodeOptionsEnvironmentVariable: false },
  asar: true,
  npmRebuild: false,
  nodeGypRebuild: false,
  buildDependenciesFromSource: false,
  publish: null,
  linux: {
    target: ["AppImage", "deb"],
    category: "Utility",
    maintainer: "Ondřej Slíva",
    synopsis: "Web based dual-panel file manager",
    syncDesktopName: true,
  },
  deb: { packageName: "fdash-desktop" },
  // No macOS package in the first release (docs/releasing.md "macOS").
  // Ad-hoc signed (`identity: "-"`, no certificate): an unsigned arm64 app is reported as
  // "damaged" by Gatekeeper, an ad-hoc signed one as from an unidentified developer, which the user
  // can open with right-click Open or `xattr -dr com.apple.quarantine` (docs/releasing.md).
  // Hardened runtime is for notarisation, which needs a Developer ID; with ad-hoc signing it would
  // reject Electron's own frameworks.
  mac: {
    target: ["dmg"],
    category: "public.app-category.utilities",
    identity: "-",
    hardenedRuntime: false,
  },
  win: { target: ["nsis"] },
  nsis: { oneClick: false, perMachine: false, allowToChangeInstallationDirectory: true },
};
