import { spawnSync } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { buildDebug } from "../../rust/cargo.mjs";
import { apiParts } from "./api-coverage/api-parts.ts";
import { recording } from "./api-coverage/record.ts";
import { coverageProblems, EXCEPTIONS } from "./api-coverage/uncovered.ts";
import { BUILT_VARIABLE, builtinPlugins } from "./harness/builtin-plugin.ts";
import { REPOSITORY, TARGET_VARIABLE } from "./harness/target.ts";
import { type ConformanceOptions, isComplete, parseOptions, USAGE } from "./options.ts";
import { FAULT_BUILD } from "./rust-executables.ts";

/** Makes and installs a plugin from the template, which takes long. */
const TEMPLATE_CASE = "**/plugin-package.conformance.ts";
/** Says what it builds, and what to install where something is missing. Built plugins take it a moment. */
const BUILD_PLUGINS = "tooling/rust-plugins/build-plugins.mjs";

/**
 * `pnpm test:conformance`: builds the core unless it is a packaged app's, and the built-in plugins that the chosen
 * cases start, then runs the cases with Vitest.
 * The plugin host is the built one (`tsc -b` first).
 */
async function main(argv: readonly string[]): Promise<number> {
  let options: ConformanceOptions;
  try {
    options = parseOptions(argv);
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n${USAGE}\n`);
    return 64;
  }
  const { target, faults, vitestArgs, withoutTemplate } = options;
  if (target.executable === undefined) {
    if (!(await buildDebug(REPOSITORY))) return 1;
    // The executable with faults is only ever a worker.
    if (faults) {
      const built = run("cargo", FAULT_BUILD, process.env);
      if (built !== 0) return built;
    }
  }
  const vitest = join(REPOSITORY, "node_modules", "vitest", "vitest.mjs");
  const args = ["--config", join(REPOSITORY, "vitest.conformance.config.ts"), ...vitestArgs];
  if (withoutTemplate) args.push("--exclude", TEMPLATE_CASE);
  const env = {
    ...process.env,
    [TARGET_VARIABLE]: JSON.stringify(target),
    FDASH_CONFORMANCE_CASES: faults ? "fault-cases" : "cases",
  };
  // Vitest itself says which files its arguments choose.
  const plugins = builtinPlugins(listed([vitest, "list", "--filesOnly", ...args], env));
  // Before the cases, because the first build takes longer than a hook may.
  if (plugins.length > 0) {
    const built = run(process.execPath, [BUILD_PLUGINS, ...plugins], process.env);
    if (built !== 0) return built;
  }
  const runCases = (more: NodeJS.ProcessEnv = {}) =>
    run(process.execPath, [vitest, "run", ...args], { ...env, [BUILT_VARIABLE]: plugins.join(" "), ...more });
  return isComplete(options) ? runComplete(runCases) : runCases();
}

/** Every case together must have used every part of the API (docs/testing.md "Every part of the API has a case"). */
async function runComplete(runCases: (env: NodeJS.ProcessEnv) => number): Promise<number> {
  const parent = join(REPOSITORY, ".test-tmp");
  await mkdir(parent, { recursive: true });
  const { code, used } = await recording(parent, runCases);
  // A case that failed may be the only one of its part.
  if (code !== 0) return code;
  const parts = await apiParts();
  const problems = coverageProblems(parts, used);
  if (problems.length === 0) {
    const excepted = Object.keys(EXCEPTIONS).length;
    process.stdout.write(
      `The cases use ${parts.length - excepted} parts of the API, ${excepted} are exceptions\n`,
    );
    return 0;
  }
  process.stderr.write(`Parts of the API without a case (tooling/conformance/src/api-coverage):\n`);
  for (const problem of problems) process.stderr.write(`  ${problem}\n`);
  return 1;
}

/** What Vitest lists. Where it lists nothing or fails, the run after it says why. */
function listed(args: readonly string[], env: NodeJS.ProcessEnv): string {
  const options = { cwd: REPOSITORY, env, encoding: "utf8" } as const;
  return spawnSync(process.execPath, args, options).stdout;
}

function run(command: string, args: readonly string[], env: NodeJS.ProcessEnv): number {
  const { status, error } = spawnSync(command, args, { cwd: REPOSITORY, env, stdio: "inherit" });
  if (error !== undefined) process.stderr.write(`${command}: ${error.message}\n`);
  return status ?? 1;
}

process.exitCode = await main(process.argv.slice(2));
