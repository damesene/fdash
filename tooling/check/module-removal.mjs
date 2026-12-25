// `pnpm check:module-removal <name>`: proves that a feature module can be removed (AGENTS.md
// "Features are modules"). It copies the working tree (tracked and new files, the way they are now)
// to `.test-tmp/module-removal-<name>/`, removes the module there the documented way, and runs the
// type build, the architecture rules and the unit and web test suites on what is left:
//
// - the module's folders `packages/web-core/src/modules/<name>/` and `apps/web/src/modules/<name>/`,
//   and `packages/contracts/src/modules/<name>/` when the module declares per-user data (ADR-0032);
// - its lines in the registries and module indexes: the import or export of `./<name>/...` and
//   the registry entry `<name>: ...`;
// - what is generated for Rust from the contracts of such a module (`pnpm gen:rust-contracts`; the Rust workspace itself
//   is not built);
// - its end-to-end specs `e2e/*-<name>.spec.ts`, those of the desktop app in `e2e/electron/`, and page objects `e2e/pages/<name>-*.ts`.
//
// The copy shares the installed packages (`node_modules`) with the repository and is deleted at
// the end. Exit code 0: the app type-checks and its tests pass without the module.
import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { pnpmCommand } from "./pnpm-command.mjs";

const name = process.argv[2];
if (name === undefined || !/^[a-z][a-z0-9-]*$/.test(name)) {
  console.error("Usage: pnpm check:module-removal <module name>");
  process.exit(2);
}

const root = fileURLToPath(new URL("../..", import.meta.url));
const copy = join(root, ".test-tmp", `module-removal-${name}`);
const MODULE_DIRS = [`packages/web-core/src/modules/${name}`, `apps/web/src/modules/${name}`];
const REGISTRATION_FILES = [
  "packages/web-core/src/modules/registry.ts",
  "packages/web-core/src/modules/index.ts",
  "apps/web/src/modules/registry.ts",
];
/** The contracts' half, only for a module that declares per-user data. */
const CONTRACTS_DIR = `packages/contracts/src/modules/${name}`;
const CONTRACTS_REGISTRATION_FILES = [
  "packages/contracts/src/modules/registry.ts",
  "packages/contracts/src/modules/index.ts",
];

function run(command, args, cwd) {
  console.log(`\n$ ${command} ${args.join(" ")}`);
  return spawnSync(command, args, { cwd, stdio: "inherit", env: { ...process.env, CI: "1" } }).status ?? 1;
}

function trackedFiles() {
  const listed = spawnSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], {
    cwd: root,
    encoding: "utf8",
  });
  if (listed.status !== 0) throw new Error(listed.stderr);
  return listed.stdout.split("\0").filter((file) => file !== "" && existsSync(join(root, file)));
}

/**
 * Copies a `node_modules` folder with its links. pnpm's links are relative on POSIX and so point into
 * the copy by themselves; on Windows they are junctions with absolute targets, which are moved there,
 * or the copy would be checked against the original packages.
 */
function copyModules(from, to) {
  if (process.platform !== "win32") {
    cpSync(from, to, { recursive: true, verbatimSymlinks: true });
    return;
  }
  mkdirSync(to, { recursive: true });
  for (const entry of readdirSync(from)) {
    const source = join(from, entry);
    const target = join(to, entry);
    const stats = lstatSync(source);
    if (stats.isSymbolicLink()) {
      symlinkSync(join(copy, relative(root, readlinkSync(source))), target, "junction");
    } else if (stats.isDirectory()) copyModules(source, target);
    else cpSync(source, target);
  }
}

/** Copies the tree; each workspace package's `node_modules` (pnpm's links) is copied as links. */
function copyTree() {
  rmSync(copy, { recursive: true, force: true });
  for (const file of trackedFiles()) {
    mkdirSync(dirname(join(copy, file)), { recursive: true });
    cpSync(join(root, file), join(copy, file));
  }
  // A junction on Windows, which needs no special rights; the type is ignored elsewhere.
  symlinkSync(join(root, "node_modules"), join(copy, "node_modules"), "junction");
  for (const group of ["apps", "packages", "plugins", "tooling", "templates"]) {
    if (!existsSync(join(root, group))) continue;
    for (const entry of readdirSync(join(root, group))) {
      const modules = join(root, group, entry, "node_modules");
      if (existsSync(modules)) copyModules(modules, join(copy, group, entry, "node_modules"));
    }
  }
  for (const project of ["e2e"]) {
    const modules = join(root, project, "node_modules");
    if (existsSync(modules)) copyModules(modules, join(copy, project, "node_modules"));
  }
}

/** Removes the module the documented way; returns what it removed. */
function removeModule() {
  const removed = [];
  const withContracts = existsSync(join(copy, CONTRACTS_DIR));
  const dirs = withContracts ? [...MODULE_DIRS, CONTRACTS_DIR] : MODULE_DIRS;
  const registrations = withContracts
    ? [...REGISTRATION_FILES, ...CONTRACTS_REGISTRATION_FILES]
    : REGISTRATION_FILES;
  for (const dir of dirs) {
    if (!existsSync(join(copy, dir))) throw new Error(`${dir} does not exist`);
    rmSync(join(copy, dir), { recursive: true });
    removed.push(`${dir}/`);
  }
  const reference = new RegExp(`["']\\./${name}/`);
  const entry = new RegExp(`^\\s*["']?${name}["']?\\s*:`);
  for (const file of registrations) {
    const lines = readFileSync(join(copy, file), "utf8").split("\n");
    const kept = lines.filter((line) => !reference.test(line) && !entry.test(line));
    if (kept.length === lines.length) throw new Error(`${file} has no line of the module "${name}"`);
    writeFileSync(join(copy, file), kept.join("\n"));
    removed.push(`${lines.length - kept.length} line(s) of ${file}`);
  }
  const isSpec = (file) => file.endsWith(`-${name}.spec.ts`);
  for (const [dir, matches] of [
    ["e2e", isSpec],
    ["e2e/electron", isSpec],
    ["e2e/pages", (file) => file.startsWith(`${name}-`)],
  ]) {
    for (const file of readdirSync(join(copy, dir)).filter(matches)) {
      rmSync(join(copy, dir, file));
      removed.push(`${dir}/${file}`);
    }
  }
  return removed;
}

copyTree();
const removed = removeModule();
console.log(`Removed the module "${name}" in ${copy}:\n  ${removed.join("\n  ")}`);
const [pnpm, ...pnpmArgs] = pnpmCommand();
// Without the data of a module the HTTP API is another one, whose version rises when the module really goes (ADR-0048).
// Deleted in the copy: `--exclude` of the command line does not reach Vitest's projects.
rmSync(join(copy, "tooling/api-guard/src/fingerprints.test.ts"));
const steps = [
  [pnpm, [...pnpmArgs, "exec", "tsc", "-b"]],
  [pnpm, [...pnpmArgs, "run", "gen:rust-contracts"]],
  [pnpm, [...pnpmArgs, "exec", "depcruise", "apps", "packages", "--config", "dependency-cruiser.config.mjs"]],
  [pnpm, [...pnpmArgs, "exec", "vitest", "run", "--project", "unit", "--project", "web"]],
];
let code = 0;
for (const [command, args] of steps) {
  code = run(command, args, copy);
  if (code !== 0) break;
}
rmSync(copy, { recursive: true, force: true });
console.log(code === 0 ? `\nThe app builds and passes without "${name}".` : `\nFailed without "${name}".`);
process.exit(code);
