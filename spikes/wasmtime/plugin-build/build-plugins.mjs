// Builds the plugins in Rust as packages, each a folder with the manifest of its JavaScript twin:
//   node build-plugins.mjs [--fetch-clang] [--out <folder>] [plugin...]
// Needs cargo with the target wasm32-unknown-unknown, and clang for `renditions` only (clang.mjs). A component is
// made again only when something it is built from has changed.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { fetchClang, findClang, noClang } from "./clang.mjs";

const spike = fileURLToPath(new URL("..", import.meta.url));
const repo = join(spike, "../..");
const cache = join(repo, "node_modules/.cache/fdash-plugins");
const TARGET = "wasm32-unknown-unknown";

/** `features`: of the crate; `c`: has C in it, so it needs clang. */
const PLUGINS = {
  checksum: { folder: "checksum", crate: "fdash-checksum-trial", file: "dist/server.wasm" },
  renditions: { folder: "renditions", crate: "fdash-renditions-trial", file: "dist/server.wasm", c: true },
  "archive-zip": {
    folder: "archive-zip",
    crate: "fdash-archive-zip",
    file: "dist/server.wasm",
  },
  // Not plugins of ours: the provider of ../tests/concurrent-calls.test.ts, and the parts of one for the tests of its JavaScript twin (../tests).
  pass: { folder: "pass", crate: "fdash-pass-trial", file: "server.wasm" },
  "renditions-testing": {
    folder: "renditions",
    crate: "fdash-renditions-trial",
    features: "testing",
    file: "testing.wasm",
    c: true,
  },
  "archive-zip-testing": { folder: "archive-zip", crate: "fdash-zip-testing", file: "testing.wasm" },
};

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

/** A hash of everything a component is built from. */
function inputHash(plugin, clang) {
  const folder = join(spike, plugin.folder);
  const sources = [
    folder,
    join(spike, "plugin-build"),
    join(spike, "rust-toolchain.toml"),
    join(repo, "packages/contracts/wit"),
  ];
  const list = ["ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", ...sources];
  const files = new Set(
    capture("git", list, repo)
      .split("\0")
      .filter((name) => name !== ""),
  );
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

function writePackage(id, folder) {
  const twin = join(repo, "plugins", id);
  const manifest = JSON.parse(readFileSync(join(twin, "manifest.json"), "utf8"));
  manifest.entry = { ...manifest.entry, runtime: "wasm", server: "dist/server.wasm" };
  // Its Rust form has no threads and writes no log.
  if (id === "renditions") manifest.capabilities = { ...manifest.capabilities, uses: [] };
  writeFileSync(join(folder, "manifest.json"), JSON.stringify(manifest, null, 2));
  if (existsSync(join(twin, "icons")))
    cpSync(join(twin, "icons"), join(folder, "icons"), { recursive: true });
}

function build(id, out) {
  const plugin = PLUGINS[id];
  const folder = join(out, "plugins", id);
  const component = join(folder, plugin.file);
  const clang = plugin.c === true ? findClang(cache) : undefined;
  if (plugin.c === true && clang === undefined)
    throw new Error(noClang(id, `node ${relative(process.cwd(), process.argv[1])}`));
  if (existsSync(join(repo, "plugins", id))) {
    mkdirSync(folder, { recursive: true });
    writePackage(id, folder);
  }
  checkTarget(join(spike, plugin.folder));
  const passFile = join(out, "built", id);
  const inputs = inputHash(plugin, clang);
  if (existsSync(passFile) && existsSync(component)) {
    if (readFileSync(passFile, "utf8") === `${inputs} ${sha256(component)}`) return "unchanged";
  }
  const target = join(out, "target");
  const env = { ...process.env, CARGO_TARGET_DIR: target };
  if (clang !== undefined) {
    env.CC_wasm32_unknown_unknown = clang.clang;
    env.AR_wasm32_unknown_unknown = clang.ar;
  }
  const args = ["build", "--release", "--locked", "--quiet", "--package", plugin.crate, "--target", TARGET];
  if (plugin.features !== undefined) args.push("--features", plugin.features);
  run("cargo", args, { cwd: join(spike, plugin.folder), env });
  mkdirSync(dirname(component), { recursive: true });
  const module = join(target, TARGET, "release", `${plugin.crate.replaceAll("-", "_")}.wasm`);
  const maker = ["run", "--release", "--locked", "--quiet", "--", module, component];
  run("cargo", maker, {
    cwd: join(spike, "plugin-build/component"),
    env: { ...process.env, CARGO_TARGET_DIR: target },
  });
  mkdirSync(dirname(passFile), { recursive: true });
  // The inputs as they were when the build began: a change during it is built by the next one.
  writeFileSync(passFile, `${inputs} ${sha256(component)}`);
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
  options: { "fetch-clang": { type: "boolean" }, out: { type: "string" } },
});
await attempt(async () => {
  const unknown = positionals.find((id) => !Object.hasOwn(PLUGINS, id));
  if (unknown !== undefined) throw new Error(`Unknown plugin ${unknown}: ${Object.keys(PLUGINS).join(", ")}`);
  if (values["fetch-clang"] === true) await fetchClang(cache);
  const out = resolve(values.out ?? join(repo, ".test-tmp/plugin-zip"));
  // One that fails keeps no other from being built.
  for (const id of positionals.length > 0 ? positionals : Object.keys(PLUGINS))
    await attempt(() => console.log(`${id}: ${build(id, out)}`));
});
