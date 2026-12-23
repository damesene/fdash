import { describe, expect, it } from "vitest";
import { parseCommand } from "./options.ts";
import { classifyRole } from "./process-tree.ts";
import { renderComparison } from "./report.ts";
import { type BenchResult, RESULT_SCHEMA_VERSION } from "./result-schema.ts";
import { metricsOf } from "./runner.ts";
import { summarize } from "./stats.ts";

describe("summarize", () => {
  it("takes the median and the nearest-rank 95th percentile", () => {
    expect(summarize([5, 1, 3])).toEqual({ median: 3, p95: 5, min: 1, max: 5 });
    expect(summarize([4, 1, 3, 2]).median).toBe(2.5);
    const hundred = Array.from({ length: 100 }, (_, index) => index + 1);
    expect(summarize(hundred).p95).toBe(95);
  });
});

describe("classifyRole", () => {
  it("names the Node core's processes by their entry and anything else by its executable", () => {
    expect(classifyRole(true, ["/usr/bin/node", "apps/server/dist/main.js"], "")).toBe("server");
    expect(classifyRole(false, ["/usr/bin/node", "/app/apps/worker/dist/main.js"], "server")).toBe("worker");
    expect(classifyRole(false, ["node", "/app/apps/plugin-host/dist/main.js"], "server")).toBe("plugin-host");
    expect(classifyRole(false, ["node", "/app/apps/plugin-host/dist/main.js"], "worker")).toBe(
      "plugin-sandbox",
    );
    expect(classifyRole(false, ["/opt/fdash/bin/fdash-worker", "--job"], "server")).toBe("fdash-worker");
    expect(classifyRole(false, [], "server")).toBe("starting-or-exiting");
  });
});

describe("parseCommand", () => {
  it("starts the built Node server by default and attaches with --url and two roots", () => {
    const run = parseCommand(["--smoke"], "/repo");
    expect(run.kind === "run" && run.options.target).toMatchObject({
      kind: "start",
      port: 18084,
      cwd: "/repo",
    });
    expect(run.kind === "run" && run.options.repeats.repetitions).toBe(1);
    const attach = parseCommand(
      ["--url", "http://h:1", "--root", "a=/x", "--root", "b=/y", "--pid", "7"],
      "/repo",
    );
    expect(attach.kind === "run" && attach.options.target).toEqual({
      kind: "attach",
      origin: "http://h:1",
      pid: 7,
    });
    expect(() => parseCommand(["--url", "http://h:1"], "/repo")).toThrow(/two --root/);
    expect(parseCommand(["--compare", "a.json", "b.json"], "/repo").kind).toBe("compare");
  });
});

function result(label: string, ms: number, pssKiB: number): BenchResult {
  const snapshot = {
    pssKiB,
    rssKiB: pssKiB * 2,
    processes: 1,
    byRole: { server: { pssKiB, rssKiB: pssKiB * 2, processes: 1 } },
  };
  return {
    schema: RESULT_SCHEMA_VERSION,
    startedAt: "2026-12-23T00:00:00.000Z",
    finishedAt: "2026-12-23T00:01:00.000Z",
    mode: "full",
    core: { label, build: "1.0.0", baseUrl: "http://127.0.0.1:18084" },
    machine: {
      cpuModel: "cpu",
      cores: 3,
      memoryMiB: 1024,
      os: "Linux",
      kernel: "6",
      arch: "x64",
      node: "v26",
      loadAverageBefore: [1, 1, 1],
      loadAverageAfter: [1, 1, 1],
    },
    memorySupported: true,
    scenarios: [
      {
        id: "list-small",
        title: "Listing",
        status: "ok",
        warmup: 1,
        repetitions: 3,
        wallMs: 10,
        parameters: {},
        metrics: metricsOf({ ms: "ms" }, [{ ms }, { ms }, { ms }]),
        memory: { idle: snapshot, peak: snapshot, after: snapshot, samples: 3 },
      },
    ],
  };
}

describe("renderComparison", () => {
  it("prints both medians and B / A per metric and per memory figure", () => {
    const table = renderComparison(result("node", 100, 102_400), result("rust", 25, 10_240));
    expect(table).toContain("| list-small | ms (ms) | 100 | 25.0 | 0.25x |");
    expect(table).toContain("| list-small | peak PSS (MiB) | 100 | 10.0 | 0.10x |");
  });
});
