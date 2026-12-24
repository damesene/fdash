import { existsSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { runBench } from "./bench.ts";
import { parseCommand } from "./options.ts";
import { renderComparison } from "./report.ts";
import { BenchResultSchema } from "./result-schema.ts";

const REPO = fileURLToPath(new URL("../../../", import.meta.url));
const WORK = `${REPO}.test-tmp/bench-smoke`;

/**
 * A port free right now, asked from the OS: the bench restarts its core on one fixed port (the
 * cold-start scenario), so it cannot take `0`, and a fixed number would collide with another run.
 */
async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  if (address === null || typeof address === "string") throw new Error("no port");
  return address.port;
}

/**
 * The smoke run of `pnpm bench:core --smoke` (docs/benchmarks.md): every scenario once, with tiny
 * sizes, against the runtime bundle of the built Node core, so the suite cannot rot while it is not part of `pnpm check`.
 * Needs `tsc -b` (the built server, like every process test).
 */
describe("core benchmark smoke run", () => {
  afterAll(() => rmSync(WORK, { recursive: true, force: true }));

  it("runs every scenario against the shipped bundle and writes a result that compares", async () => {
    const command = parseCommand(
      [
        "--smoke",
        "--port",
        String(await freePort()),
        "--label",
        "smoke",
        "--work-dir",
        `${WORK}/work`,
        "--out-dir",
        `${WORK}/out`,
      ],
      REPO,
    );
    if (command.kind !== "run") throw new Error("expected a run command");

    const { result, jsonPath, markdownPath } = await runBench(command.options, REPO);

    const byId = new Map(result.scenarios.map((scenario) => [scenario.id, scenario]));
    const problems = result.scenarios
      .filter((scenario) => scenario.status === "failed")
      .map((scenario) => `${scenario.id}: ${scenario.reason ?? ""}`);
    expect(problems).toEqual([]);
    // Only the sort (no server-side sort in the API) and, where plugins are not built (CI's process
    // job), the checksum plugin may be missing.
    const unsupported = result.scenarios
      .filter((scenario) => scenario.status === "unsupported")
      .map((s) => s.id);
    expect(unsupported.filter((id) => id !== "checksum-big-file")).toEqual(["list-large-sorted"]);
    expect(byId.get("list-large")?.metrics.bytes?.median).toBeGreaterThan(0);
    expect(byId.get("cold-start")?.metrics.firstListingMs?.samples).toHaveLength(1);
    expect(byId.get("many-jobs")?.events?.byType["job.updated"]).toBeGreaterThanOrEqual(10);
    expect(result.core.runtime).toBe("bundle");
    if (process.platform === "linux" || process.platform === "win32") {
      expect(result.memorySupported).toBe(true);
      const measure = process.platform === "linux" ? "pssKiB" : "privateWorkingSetKiB";
      const copy = byId.get("copy-small-files");
      // A job worker ran beside the server while the copy did.
      expect(Object.keys(copy?.memory?.peak.byRole ?? {})).toEqual(
        expect.arrayContaining(["server", "worker"]),
      );
      expect(copy?.memory?.peak.byRole.worker?.[measure]).toBeGreaterThan(0);
      expect(copy?.cpu?.totalMs).toBeGreaterThan(0);
    }

    const reread = BenchResultSchema.parse(JSON.parse(readFileSync(jsonPath, "utf8")));
    expect(readFileSync(markdownPath, "utf8")).toContain("| copy-small-files |");
    expect(renderComparison(reread, reread)).toContain("| list-small | ms (ms) |");
    // The test data is gone; only the results stay.
    expect(existsSync(`${WORK}/work`)).toBe(false);
  }, 180_000);
});
