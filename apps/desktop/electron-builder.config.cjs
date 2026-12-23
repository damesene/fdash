// electron-builder configuration of the desktop app (docs/releasing.md "Desktop line"). Run
// `pnpm --filter @fdash-app/desktop package` after `tooling/desktop/stage-desktop.mjs` staged `stage/`.
// Not signed with a certificate for now (no auto-update, no Developer ID or Authenticode signing in
// desktop-v0.1.0); macOS builds are ad-hoc signed.
const { cpSync, readFileSync } = require("node:fs");
const { join } = require("node:path");

const root = join(__dirname, "..", "..");
const coreVersion = JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version;
const electronVersion = JSON.parse(readFileSync(join(__dirname, "package.json"), "utf8")).devDependencies
  .electron;

/** @type {import("electron-builder").Configuration} */
module.exports = {
  appId: "io.github.damesene.fdash",
  productName: "fdash",
  electronVersion,
  directories: { app: "stage/app", output: "release" },
  // `${version}` is the desktop app's version (its release line); the core's is named too.
  // Built on each OS for its own architecture: Node's names (x64, arm64), where electron-builder's
  // `${arch}` would say x86_64 or amd64 depending on the target.
  artifactName: `fdash-desktop-\${version}-core-${coreVersion}-\${os}-${process.arch}.\${ext}`,
  // app.asar holds the bootstrap alone: no dependencies are collected into it.
  files: ["bootstrap.cjs", "package.json", "!**/node_modules/**"],
  // The app, its core and the built-in plugins as real files in `resources/core` (ADR-0006):
  // workers and plugin hosts are forked from them under the Node permission model, which grants
  // real paths. Copied after packing rather than as `extraResources`, which drops the pnpm
  // `node_modules` tree; its links stay links, except on Windows, where creating links needs a
  // privilege, so they are copied as files.
  afterPack: async (context) => {
    cpSync(
      join(__dirname, "stage", "core"),
      join(context.packager.getResourcesDir(context.appOutDir), "core"),
      {
        recursive: true,
        verbatimSymlinks: context.electronPlatformName !== "win32",
        dereference: context.electronPlatformName === "win32",
      },
    );
  },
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
  // Ad-hoc signed (`identity: "-"`, no certificate): an unsigned arm64 app is reported as
  // "damaged" by Gatekeeper, an ad-hoc signed one as from an unidentified developer, which the user
  // can open with right-click Open or `xattr -dr com.apple.quarantine` (README, docs/releasing.md).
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
