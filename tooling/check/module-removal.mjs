// `pnpm check:module-removal <name>`: proves that a feature module can be removed (AGENTS.md
// "Features are modules"). It copies the working tree (tracked and new files, the way they are now)
// to `.test-tmp/module-removal-<name>/`, removes the module there the documented way, and runs the
// type build, the architecture rules and the unit and web test suites on what is left:
//
// - the module's folder on every side that has one: `packages/web-core/src/modules/<name>/`,
//   `apps/web/src/modules/<name>/`, `packages/contracts/src/modules/<name>/` and `rust/modules/<name>/` (ADR-0056);
// - its lines where it is wired in: the import or export of `./<name>/...`, the entry `<name>: ...`, the spread of what
//   such an import brought, and for the core the crate in two `Cargo.toml`, in `server/src/modules.rs` and in
//   `RUST_MODULES`;
// - what is generated for Rust from the contracts (`pnpm gen:rust-contracts`);
// - its end-to-end specs `e2e/*-<name>.spec.ts`, those of the desktop app in `e2e/electron/`, page objects
//   `e2e/pages/<name>-*.ts`, and its cases and harness files `<name>*.ts` of the conformance suite.
//
// With a part in the core the Rust workspace is linted and tested too, in the target folder of the repository, so only
// the crates of the workspace are compiled again.
//
// The copy shares the installed packages (`node_modules`) with the repository and is deleted at
// the end. Exit code 0: the app type-checks, the core builds and the tests pass without the module.
import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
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
const crate = `fdash-${name}`;
/** The folders a module can have, each with the files that name the module. */
const SIDES = [
  {
    dir: `packages/web-core/src/modules/${name}`,
    wiredIn: ["packages/web-core/src/modules/registry.ts", "packages/web-core/src/modules/index.ts"],
  },
  { dir: `apps/web/src/modules/${name}`, wiredIn: ["apps/web/src/modules/registry.ts"] },
  {
    dir: `packages/contracts/src/modules/${name}`,
    wiredIn: ["packages/contracts/src/modules/registry.ts", "packages/contracts/src/modules/index.ts"],
  },
  {
    dir: `rust/modules/${name}`,
    wiredIn: [
      "rust/Cargo.toml",
      "rust/crates/server/Cargo.toml",
      "rust/crates/server/src/modules.rs",
      "tooling/architecture/src/rust-workspace.ts",
    ],
  },
];

function run(command, args, cwd, env) {
  console.log(`\n$ ${command} ${args.join(" ")}`);
  return (
    spawnSync(command, args, { cwd, stdio: "inherit", env: { ...process.env, CI: "1", ...env } }).status ?? 1
  );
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

/**
 * zod itself instead of its link: tests of the core start plugin hosts, which may read only below the copy, and the link
 * ends in the packages of the repository. After the type build, which cannot name the types of such a copy.
 */
function copyZod() {
  const zod = "packages/contracts/node_modules/zod";
  rmSync(join(copy, zod), { recursive: true });
  cpSync(realpathSync(join(root, zod)), join(copy, zod), { recursive: true });
}

/** The text without what wires the module in: whole lines, and its entry in the list of the core's modules. */
function withoutModule(text) {
  const reference = new RegExp(`["']\\./${name}/`);
  const entries = [
    reference,
    new RegExp(`^\\s*["']?${name}["']?\\s*:`),
    new RegExp(`^${crate}(\\.workspace)?\\s*=`),
  ];
  const lines = text.replace(new RegExp(`&${crate.replaceAll("-", "_")}::MODULE(,\\s*)?`), "").split("\n");
  const imported = lines
    .filter((line) => reference.test(line))
    .flatMap((line) => /^import \{(.*)\}/.exec(line)?.[1]?.split(",") ?? [])
    .map((identifier) => identifier.trim());
  return lines
    .filter((line) => !entries.some((entry) => entry.test(line)))
    .filter((line) => !imported.some((identifier) => line.trim() === `...${identifier},`))
    .join("\n");
}

/** Removes the module the documented way; returns what it removed. */
function removeModule() {
  const removed = [];
  const sides = SIDES.filter(({ dir }) => existsSync(join(copy, dir)));
  if (sides.length === 0) throw new Error(`There is no module "${name}"`);
  for (const { dir, wiredIn } of sides) {
    rmSync(join(copy, dir), { recursive: true });
    removed.push(`${dir}/`);
    for (const file of wiredIn) {
      const text = readFileSync(join(copy, file), "utf8");
      const rest = withoutModule(text);
      if (rest === text) throw new Error(`${file} does not name the module "${name}"`);
      writeFileSync(join(copy, file), rest);
      removed.push(`its lines in ${file}`);
    }
  }
  const isOfModule = (file) => file.startsWith(`${name}.`) || file.startsWith(`${name}-`);
  const isSpec = (file) => file.endsWith(`-${name}.spec.ts`);
  for (const [dir, matches] of [
    ["e2e", isSpec],
    ["e2e/electron", isSpec],
    ["e2e/pages", (file) => file.startsWith(`${name}-`)],
    ["tooling/conformance/src/cases", isOfModule],
    ["tooling/conformance/src/harness", isOfModule],
  ]) {
    for (const file of readdirSync(join(copy, dir)).filter(matches)) {
      rmSync(join(copy, dir, file));
      removed.push(`${dir}/${file}`);
    }
  }
  return removed;
}

const inCore = existsSync(join(root, "rust/modules", name));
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
// Offline and without `--locked`: the lock file loses the crate.
const cargo = { CARGO_TARGET_DIR: join(root, "rust/target"), CARGO_NET_OFFLINE: "true" };
const coreSteps = [
  ["cargo", ["clippy", "--workspace", "--all-targets", "--quiet", "--", "-D", "warnings"]],
  ["cargo", ["test", "--workspace", "--quiet"]],
];
/** The exit code of the first step that fails, or 0. */
const firstFailure = (list, cwd, env) =>
  list.reduce((code, [command, args]) => (code === 0 ? run(command, args, cwd, env) : code), 0);

let code = firstFailure(steps, copy);
if (code === 0 && inCore) {
  copyZod();
  code = firstFailure(coreSteps, join(copy, "rust"), cargo);
}
rmSync(copy, { recursive: true, force: true });
console.log(code === 0 ? `\nThe app builds and passes without "${name}".` : `\nFailed without "${name}".`);
process.exit(code);
