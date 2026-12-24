// Builds the plugins in Rust: `plugins/<id>/dist/server.wasm`, and the parts of two for the tests of both forms:
//   node build-plugins.mjs [--fetch-clang] [--testing] [plugin...]
// Needs cargo with the target wasm32-unknown-unknown, and clang for `renditions` only (clang.mjs). A component is
// made again only when something it is built from has changed.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { parseArgs } from "node:util";
import { fetchClang, findClang, noClang } from "./clang.mjs";
import { ALL, cache, here, inRust, PLUGINS, repo, TARGET, target, workspace } from "./plugins.mjs";

function run(command, args, options = {}) {
  const { status, error } = spawnSync(command, args, { stdio: "inherit", ...options });
  if (error?.code === "ENOENT") throw new Error(`${command} was not found; install Rust (https://rustup.rs)`);
  if (status !== 0) throw new Error(`${command} ${args[0]} ended with ${status}`);
}

const capture = (command, args, cwd) => {
  const { status, stdout } = spawnSync(command, args, { cwd, encoding: "utf8" });
  if (status !== 0)
    throw new Error(
      `${command} ${args.join(" ")} failed${command === "cargo" ? "; is Rust installed?" : ""}`,
    );
  return stdout;
};

/** rustup installs the target named in rust-toolchain.toml, but not where RUSTUP_TOOLCHAIN chooses the toolchain. */
function checkTarget(folder) {
  const libraries = capture("rustc", ["--print", "target-libdir", "--target", TARGET], folder);
  if (!existsSync(libraries.trim()))
    throw new Error(`Rust has no target ${TARGET}: rustup target add ${TARGET}`);
}

/** What an older build left in `dist`, its JavaScript form before all, would ship with a plugin in Rust. */
function removeOthers(dist) {
  if (!inRust(join(dist, ".."))) return;
  const kept = ["server.wasm", "licenses", ".tsbuildinfo"];
  for (const name of existsSync(dist) ? readdirSync(dist) : [])
    if (!kept.includes(name)) rmSync(join(dist, name), { recursive: true });
}

/**
 * A hash of everything a component is built from. The other plugins are in it for the workspace they share.
 * Undefined without git (the image build), which lists the files: then it is always built.
 */
function inputHash(plugin, clang) {
  const folder = join(workspace, plugin.folder);
  const sources = ["plugins/**/*.rs", "plugins/**/*.toml", "plugins/**/*.wit", "plugins/**/*.h"].map(
    (pattern) => `:(glob)${pattern}`,
  );
  sources.push("plugins/Cargo.lock", "packages/fdash-plugin-sdk", "packages/contracts/wit");
  sources.push("tooling/rust-plugins/component", ":(glob)tooling/rust-plugins/*.mjs");
  const list = ["ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", ...sources];
  const listed = spawnSync("git", list, { cwd: repo, encoding: "utf8" });
  if (listed.status !== 0) return undefined;
  const files = new Set(listed.stdout.split("\0").filter((name) => name !== ""));
  const flags = Object.entries(process.env).filter(([name]) =>
    /^(RUSTFLAGS|CARGO_|C(C|FLAGS|XX)|AR)/.test(name),
  );
  const settings = flags
    .filter(([name]) => name !== "CARGO_TARGET_DIR" && name !== "CARGO_BUILD_JOBS")
    .sort();
  const hash = createHash("sha256").update(JSON.stringify([plugin, settings, clang?.version]));
  hash.update(capture("cargo", ["--version", "--verbose"], folder));
  for (const name of [...files].sort()) {
    hash.update(`\0${name}\0`);
    if (existsSync(join(repo, name))) hash.update(readFileSync(join(repo, name)));
  }
  return hash.digest("hex");
}

const sha256 = (file) => createHash("sha256").update(readFileSync(file)).digest("hex");

function build(id) {
  const plugin = ALL[id];
  const folder = join(workspace, plugin.folder);
  const component = join(workspace, plugin.component);
  if (Object.hasOwn(PLUGINS, id)) removeOthers(dirname(component));
  const clang = plugin.c === true ? findClang(cache) : undefined;
  if (plugin.c === true && clang === undefined)
    throw new Error(noClang(id, `node ${relative(process.cwd(), process.argv[1])}`));
  checkTarget(folder);
  const passFile = join(cache, "built", id);
  const inputs = inputHash(plugin, clang);
  if (inputs !== undefined && existsSync(passFile) && existsSync(component)) {
    if (readFileSync(passFile, "utf8") === `${inputs} ${sha256(component)}`) return "unchanged";
  }
  const env = { ...process.env, CARGO_TARGET_DIR: target };
  if (clang !== undefined) {
    env.CC_wasm32_unknown_unknown = clang.clang;
    env.AR_wasm32_unknown_unknown = clang.ar;
  }
  const args = ["build", "--release", "--locked", "--quiet", "--package", plugin.crate, "--target", TARGET];
  if (plugin.features !== undefined) args.push("--features", plugin.features);
  // The settings of cargo that a plugin needs lie in its folder.
  run("cargo", args, { cwd: folder, env });
  mkdirSync(dirname(component), { recursive: true });
  const module = join(target, TARGET, "release", `${plugin.crate.replaceAll("-", "_")}.wasm`);
  const maker = ["run", "--release", "--locked", "--quiet", "--", module, component];
  run("cargo", maker, { cwd: join(here, "component"), env: { ...process.env, CARGO_TARGET_DIR: target } });
  if (inputs !== undefined) {
    mkdirSync(dirname(passFile), { recursive: true });
    // The inputs as they were when the build began: a change during it is built by the next one.
    writeFileSync(passFile, `${inputs} ${sha256(component)}`);
  }
  return `${readFileSync(component).length} bytes`;
}

async function attempt(work) {
  try {
    await work();
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { "fetch-clang": { type: "boolean" }, testing: { type: "boolean" } },
});
await attempt(async () => {
  const unknown = positionals.find((id) => !Object.hasOwn(ALL, id));
  if (unknown !== undefined) throw new Error(`Unknown plugin ${unknown}: ${Object.keys(ALL).join(", ")}`);
  if (values["fetch-clang"] === true) await fetchClang(cache);
  const all = values.testing === true ? ALL : PLUGINS;
  // One that fails keeps no other from being built.
  for (const id of positionals.length > 0 ? positionals : Object.keys(all))
    await attempt(() => console.log(`${id}: ${build(id)}`));
});
