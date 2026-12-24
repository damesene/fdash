import { existsSync, readFileSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildDebug, debugExecutable } from "../../rust/cargo.mjs";
import { runBench } from "./bench.ts";
import { freePort } from "./free-port.ts";
import { runMatrix } from "./matrix.ts";
import type { Row } from "./matrix-table.ts";
import { parseCommand } from "./options.ts";
import { renderComparison } from "./report.ts";
import { BenchResultSchema } from "./result-schema.ts";

const REPO = fileURLToPath(new URL("../../../", import.meta.url));
const WORK = `${REPO}.test-tmp/bench-smoke`;

/**
 * The smoke run of `pnpm bench:core --smoke` (docs/benchmarks.md): every scenario once, with tiny
 * sizes, so the suite cannot rot while it is not part of `pnpm check`. The debug build of the core takes
 * part: what is measured does not matter here. Needs `tsc -b` (the plugin host, like every process test).
 */
describe("core benchmark smoke run", () => {
  beforeAll(async () => {
    // Nothing to do when it is built. Else it may take minutes, or wait for the Rust tests of `pnpm check`.
    expect(await buildDebug(REPO)).toBe(true);
  }, 900_000);
  afterAll(() => rmSync(WORK, { recursive: true, force: true }));

  it("runs every scenario against the shipped bundle and writes a result that compares", async () => {
    const command = parseCommand(
      [
        "--smoke",
        "--rust-binary",
        debugExecutable(REPO),
        "--port",
        // The bench restarts its core on one fixed port, so it cannot take 0; a fixed number would
        // collide with another run.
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
    // job), what they do may be missing.
    const ofPlugins = /^(checksum-|thumbnails$|zip-|plugin-start-|plugins-at-rest$)/;
    const unsupported = result.scenarios
      .filter((scenario) => scenario.status === "unsupported")
      .map((s) => s.id);
    expect(unsupported.filter((id) => !ofPlugins.test(id))).toEqual(["list-large-sorted"]);
    expect(byId.get("worker-start")?.metrics.firstMessageMs?.samples).toHaveLength(1);
    expect(byId.get("list-large")?.metrics.bytes?.median).toBeGreaterThan(0);
    expect(byId.get("cold-start")?.metrics.firstListingMs?.samples).toHaveLength(1);
    expect(byId.get("many-jobs")?.events?.byType["job.updated"]).toBeGreaterThanOrEqual(10);
    expect(result.core.runtime).toBe("rust-release");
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

  it("alternates two cores over two rounds and finds that they answer the same", async () => {
    const work = `${WORK}/matrix`;
    const only = "cold-start,worker-start,list-small,copy-small-files,upload-put";
    const command = parseCommand(
      ["--matrix", "--smoke", "--cores", "rust,rust", "--rounds", "2", "--only", only]
        .concat(["--rust-binary", debugExecutable(REPO), "--port", String(await freePort())])
        .concat(["--work-dir", `${work}/work`, "--out-dir", `${work}/out`]),
      REPO,
    );
    if (command.kind !== "matrix") throw new Error("expected a comparison");

    const { problems, markdownPath, jsonPath } = await runMatrix(command.options, REPO);

    expect(problems).toEqual([]);
    const table = readFileSync(markdownPath, "utf8");
    expect(table).toContain("2 rounds, in the order rust, rust-2; rust-2, rust.");
    expect(table).toMatch(/\| worker-start \| firstMessageMs \(ms\) \| [\d.]+ \(/);
    const { rows } = JSON.parse(readFileSync(jsonPath, "utf8")) as { rows: Row[] };
    const copies = rows.find((row) => row.scenario === "copy-small-files" && row.measure === "ms");
    expect(copies?.cells).toMatchObject({ rust: { samples: 2 }, "rust-2": { samples: 2 } });
    expect(existsSync(`${work}/work`) || existsSync(`${work}/work-runtime`)).toBe(false);
  }, 180_000);
});
