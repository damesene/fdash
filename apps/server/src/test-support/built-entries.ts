import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

/** The repository root. */
const REPOSITORY = fileURLToPath(new URL("../../../../", import.meta.url));

/** The packages a job worker and a plugin host load (their own and every workspace import). */
const CHILD_PACKAGES = [
  "packages/domain",
  "packages/application",
  "packages/contracts",
  "packages/core-api",
  "packages/adapters-node",
  "packages/job-runtime",
  "apps/worker",
  "apps/plugin-host",
];

function newestSourceMs(dir: string): number {
  let newest = 0;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) newest = Math.max(newest, newestSourceMs(path));
    else if (entry.name.endsWith(".ts")) newest = Math.max(newest, statSync(path).mtimeMs);
  }
  return newest;
}

/**
 * Process tests start the built worker and plugin host (`dist/main.js`), as production does:
 * running them from TypeScript sources strips the types of every module again in every process
 * the suite starts, which cost about a third of the suite's CPU time (docs/progress/m6-performance.md).
 * The suite needs `tsc -b` first (docs/testing.md "Test suites"); this check turns a stale build into
 * a clear failure instead of a test of old code.
 */
export function assertChildrenBuilt(): void {
  const stale = CHILD_PACKAGES.filter((pkg) => {
    let built: number;
    try {
      built = statSync(join(REPOSITORY, pkg, "dist", ".tsbuildinfo")).mtimeMs;
    } catch {
      return true;
    }
    return newestSourceMs(join(REPOSITORY, pkg, "src")) > built;
  });
  if (stale.length > 0) {
    throw new Error(`Run \`tsc -b\` first: the build of ${stale.join(", ")} is older than its sources`);
  }
}
