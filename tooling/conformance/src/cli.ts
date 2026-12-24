import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { buildDebug } from "../../rust/cargo.mjs";
import { REPOSITORY, TARGET_VARIABLE } from "./harness/target.ts";
import { type ConformanceOptions, parseOptions, USAGE } from "./options.ts";
import { FAULT_BUILD } from "./rust-executables.ts";

/**
 * `pnpm test:conformance`: builds the Rust executable when it takes part and is not a packaged app's, then
 * runs the cases with Vitest. The Node core is the built one (`tsc -b` first).
 */
async function main(argv: readonly string[]): Promise<number> {
  let options: ConformanceOptions;
  try {
    options = parseOptions(argv);
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n${USAGE}\n`);
    return 64;
  }
  const { target, faults, vitestArgs } = options;
  if (target.executable === undefined && (target.core === "rust" || target.worker === "rust")) {
    if (!(await buildDebug(REPOSITORY))) return 1;
    // The executable with faults is only ever a worker.
    if (faults && target.worker === "rust") {
      const built = run("cargo", FAULT_BUILD, process.env);
      if (built !== 0) return built;
    }
  }
  const vitest = join(REPOSITORY, "node_modules", "vitest", "vitest.mjs");
  return run(
    process.execPath,
    [vitest, "run", "--config", join(REPOSITORY, "vitest.conformance.config.ts"), ...vitestArgs],
    {
      ...process.env,
      [TARGET_VARIABLE]: JSON.stringify(target),
      FDASH_CONFORMANCE_CASES: faults ? "fault-cases" : "cases",
    },
  );
}

function run(command: string, args: readonly string[], env: NodeJS.ProcessEnv): number {
  const { status, error } = spawnSync(command, args, { cwd: REPOSITORY, env, stdio: "inherit" });
  if (error !== undefined) process.stderr.write(`${command}: ${error.message}\n`);
  return status ?? 1;
}

process.exitCode = await main(process.argv.slice(2));
