// Stages the runtime files of the Docker image into one folder (Dockerfile, build stage), so the
// runtime stage copies exactly what the server, the worker and the plugin host need and nothing else:
// no sources, tests, type declarations, build tools or web-only packages.
//
// Run after `pnpm build` and after a fresh production install filtered to the runtime apps
// (`pnpm install --prod --filter <app>...`), so `node_modules` holds their dependency closure only.
// The workspace packages to stage are the `workspace:` dependency closure of the runtime apps, read
// from their package.json files, so a new dependency needs no change here.
//
// The desktop app stages the same files plus its own app (`--with apps/desktop`, see
// tooling/desktop/stage-desktop.mjs): its core process runs this core.
//
// Usage: node tooling/docker/stage-runtime.mjs <target> [--with <app folder>]...
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { join, resolve } from "node:path";

/** The processes the image runs (brief 7): the server forks workers and plugin hosts. */
const IMAGE_APPS = ["apps/server", "apps/worker", "apps/plugin-host"];
/** Built outputs that are not needed at run time (tests, declarations, source maps, build info). */
const DROPPED_FILE = /(\.test\.js|\.d\.ts|\.map|\.tsbuildinfo)$/;
/** Folders of compiled test helpers; production code never imports them. */
const DROPPED_DIR = new Set(["test-support", "testing"]);
/** Plugin folder entries that are sources or build configuration, not part of the plugin package. */
const PLUGIN_SOURCES = new Set([".turbo", "node_modules", "src", "tsconfig.json", "vite.config.ts"]);

const repo = resolve(".");
const [targetArgument, ...options] = process.argv.slice(2);
const target = resolve(targetArgument ?? "");
const extraApps = options.flatMap((option, index) => (options[index - 1] === "--with" ? [option] : []));
if (
  targetArgument === undefined ||
  target === repo ||
  options.length !== extraApps.length * 2 ||
  options.some((option, index) => index % 2 === 0 && option !== "--with")
) {
  console.error("Usage: node tooling/docker/stage-runtime.mjs <target folder> [--with <app folder>]...");
  process.exit(2);
}
const RUNTIME_APPS = [...IMAGE_APPS, ...extraApps];

const readJson = (file) => JSON.parse(readFileSync(file, "utf8"));

/** Folder of every workspace package by name (pnpm-workspace.yaml globs are one level deep). */
function workspaceFolders() {
  const folders = new Map();
  for (const parent of ["apps", "packages"]) {
    for (const name of readdirSync(join(repo, parent))) {
      const file = join(repo, parent, name, "package.json");
      if (existsSync(file)) folders.set(readJson(file).name, `${parent}/${name}`);
    }
  }
  return folders;
}

/** The runtime apps and every workspace package they depend on, directly or not. */
function runtimeClosure() {
  const folders = workspaceFolders();
  const pending = [...RUNTIME_APPS];
  const seen = new Set();
  while (pending.length > 0) {
    const folder = pending.pop();
    if (folder === undefined || seen.has(folder)) continue;
    seen.add(folder);
    const { dependencies = {} } = readJson(join(repo, folder, "package.json"));
    for (const [name, range] of Object.entries(dependencies)) {
      if (!String(range).startsWith("workspace:")) continue;
      const dependency = folders.get(name);
      if (dependency === undefined) throw new Error(`${folder} depends on unknown ${name}`);
      pending.push(dependency);
    }
  }
  return [...seen].sort();
}

function copyFiltered(from, to) {
  cpSync(from, to, {
    recursive: true,
    verbatimSymlinks: true,
    filter: (source) => {
      const name = source.slice(source.lastIndexOf("/") + 1);
      if (statSync(source).isDirectory()) return !DROPPED_DIR.has(name);
      return !DROPPED_FILE.test(name);
    },
  });
}

rmSync(target, { recursive: true, force: true });
mkdirSync(target, { recursive: true });
cpSync(join(repo, "package.json"), join(target, "package.json"));
// The pnpm virtual store of the filtered production install; package links point into it.
cpSync(join(repo, "node_modules"), join(target, "node_modules"), { recursive: true, verbatimSymlinks: true });

const staged = runtimeClosure();
for (const folder of staged) {
  cpSync(join(repo, folder, "package.json"), join(target, folder, "package.json"));
  copyFiltered(join(repo, folder, "dist"), join(target, folder, "dist"));
  const modules = join(repo, folder, "node_modules");
  if (existsSync(modules)) {
    cpSync(modules, join(target, folder, "node_modules"), { recursive: true, verbatimSymlinks: true });
  }
}

// The static web bundle: served as files, so no React or other web package is needed at run time.
cpSync(join(repo, "apps/web/dist"), join(target, "apps/web/dist"), { recursive: true });

// Built-in plugins: manifest, bundled entries and assets per folder (brief 8.3).
for (const plugin of readdirSync(join(repo, "plugins"))) {
  const folder = join(repo, "plugins", plugin);
  if (!existsSync(join(folder, "manifest.json"))) continue;
  for (const entry of readdirSync(folder)) {
    if (PLUGIN_SOURCES.has(entry)) continue;
    copyFiltered(join(folder, entry), join(target, "plugins", plugin, entry));
  }
}

// pnpm's hoisted links to workspace packages outside the runtime closure point nowhere here;
// electron-builder on Windows fails on such a junction, so none may ship.
execFileSync(process.execPath, [join(repo, "tooling/release/src/cli.ts"), "prune-links", target], {
  stdio: "inherit",
});
console.log(`Staged ${staged.join(", ")}, apps/web/dist and the built-in plugins into ${target}`);
