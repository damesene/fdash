import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { answerOf, difference, listingAnswer } from "./answers.ts";
import { CORE_IDS, comparedCore } from "./cores.ts";
import { expectContent, expectGone, expectSameFolder, patternDigest } from "./disk-checks.ts";
import { dataPattern, writeBigFile, writeFolder } from "./fixtures.ts";
import { roundOrders } from "./matrix.ts";
import { type MatrixRun, matrixTable } from "./matrix-table.ts";
import { parseCommand } from "./options.ts";
import { classifyRole } from "./process-tree.ts";
import { RESULT_SCHEMA_VERSION, type ScenarioResult } from "./result-schema.ts";
import { metricsOf } from "./runner.ts";

const answer = answerOf(["copied"]);

function run(core: string, round: number, ms: number, scenario: Partial<ScenarioResult> = {}): MatrixRun {
  const machine = {
    cpuModel: "cpu",
    cores: 4,
    memoryMiB: 1024,
    os: "Linux",
    kernel: "6",
    arch: "x64",
    node: "v26",
    loadAverageBefore: [0],
    loadAverageAfter: [0],
  };
  const metrics = metricsOf({ ms: "ms" }, [{ ms }, { ms: ms + 2 }]);
  const base = { id: "copy", title: "Copy", status: "ok" as const, warmup: 1, repetitions: 2, wallMs: 1 };
  return {
    core,
    round,
    result: {
      schema: RESULT_SCHEMA_VERSION,
      startedAt: "",
      finishedAt: "",
      mode: "full",
      core: { label: core, build: "dev", baseUrl: "" },
      machine,
      memorySupported: true,
      scenarios: [{ ...base, parameters: {}, metrics, answer, ...scenario }],
    },
  };
}

describe("matrixTable", () => {
  it("takes the median and the spread of the samples of all rounds", () => {
    const runs = [run("node", 1, 10), run("rust", 1, 4), run("rust", 2, 5), run("node", 2, 20)];
    const { rows, problems } = matrixTable(["node", "rust"], runs);
    expect(problems).toEqual([]);
    expect(rows).toEqual([
      {
        scenario: "copy",
        measure: "ms",
        unit: "ms",
        level: "summary",
        cells: {
          node: { median: 16, min: 10, max: 22, samples: 4 },
          rust: { median: 5.5, min: 4, max: 7, samples: 4 },
        },
      },
    ]);
  });

  it("gives no figure to a core that failed in one round, however fast the others were", () => {
    const failed = run("rust", 2, 1, { status: "failed", reason: "the job failed" });
    const { rows, problems } = matrixTable(["node", "rust"], [run("node", 1, 10), run("rust", 1, 1), failed]);
    expect(rows[0]?.cells.rust).toBe("failed in round 2: the job failed");
    expect(problems).toEqual(["rust, copy: failed in round 2: the job failed"]);
  });

  it("counts another answer, a missing one and a core that did not start as failures", () => {
    const other = run("rust", 1, 1, { answer: answerOf(["skipped"]) });
    expect(matrixTable(["node", "rust"], [run("node", 1, 10), other]).problems).toEqual([
      expect.stringContaining("another answer than the first core's"),
    ]);
    const stopped: MatrixRun = { core: "rust", round: 1, result: undefined, error: "no health" };
    expect(matrixTable(["node", "rust"], [run("node", 1, 10), stopped]).problems).toEqual([
      "rust, round 1: no health",
      "rust, copy: failed in round 1: no health",
    ]);
    const without = run("rust", 1, 1, { status: "unsupported", reason: "no plugin", metrics: {} });
    expect(matrixTable(["node", "rust"], [run("node", 1, 10), without]).rows[0]?.cells.rust).toMatch(
      /failed/,
    );
  });
});

describe("the cores of a comparison", () => {
  it("run once at every place in the order", () => {
    const orders = roundOrders(["a", "b", "c"], 3);
    expect(orders).toEqual([
      ["a", "b", "c"],
      ["b", "c", "a"],
      ["c", "a", "b"],
    ]);
  });

  it("differ only in the worker and the validation of responses", () => {
    const [node, nodeWorker, rust, unvalidated] = CORE_IDS.map((id) => comparedCore(id, "/app", "/fdash"));
    expect(node?.start.command[0]).toBe(process.execPath);
    expect(nodeWorker?.start.extraEnv.FDASH_WORKER_ENTRY).toBe(join("/app", "apps/worker/dist/main.js"));
    expect(nodeWorker?.start.worker).toEqual([process.execPath, join("/app", "apps/worker/dist/main.js")]);
    expect(rust?.start).toMatchObject({ command: ["/fdash"], worker: ["/fdash"] });
    expect(rust?.start.extraEnv).toMatchObject({ FDASH_VALIDATE_RESPONSES: "1" });
    expect(unvalidated?.start).toEqual({
      ...rust?.start,
      extraEnv: { ...rust?.start.extraEnv, FDASH_VALIDATE_RESPONSES: "0" },
    });
    expect(() => comparedCore("go", "/app", "/fdash")).toThrow(/--cores takes/);
  });

  it("run the same Rust core with WebAssembly plugins, in Node and in another program", () => {
    const wasm = { plugins: undefined, javascript: "/js", host: "/host", cache: "/cache" };
    const plain = comparedCore("rust", "/app", "/fdash").start;
    const node = comparedCore("rust-wasm-node", "/app", "/fdash", wasm).start;
    const host = comparedCore("rust-wasm-host", "/app", "/fdash", wasm).start;
    const env = { ...plain.extraEnv, FDASH_BUILTIN_PLUGINS_DIR: "/app-wasm-plugins" };
    expect(node).toEqual({ ...plain, extraEnv: env });
    expect(host).toEqual({ ...plain, extraEnv: { ...env, FDASH_NODE: "/host" }, compiledPlugins: "/cache" });
    expect(() => comparedCore("rust-wasm-node", "/app", "/fdash")).toThrow(
      /needs --wasm-plugins or --javascript-plugins/,
    );
    expect(() => comparedCore("rust-wasm-host", "/app", "/fdash", { ...wasm, host: undefined })).toThrow(
      /needs --wasm-host/,
    );
    expect(() => parseCommand(["--wasm-host", "/host"], "/repo")).toThrow(/belong to --matrix/);
  });

  it("are chosen on the command line, all of them by default", () => {
    const all = parseCommand(["--matrix"], "/repo");
    expect(all.kind === "matrix" && all.options).toMatchObject({ cores: CORE_IDS, rounds: 4 });
    const two = parseCommand(["--matrix", "--cores", "node,rust", "--rounds", "6"], "/repo");
    expect(two.kind === "matrix" && two.options).toMatchObject({ cores: ["node", "rust"], rounds: 6 });
    expect(() => parseCommand(["--matrix", "--command", "x"], "/repo")).toThrow(/--matrix chooses/);
    expect(() => parseCommand(["--rounds", "2"], "/repo")).toThrow(/belong to --matrix/);
  });

  it("have workers of the same role, also when one is the server's own executable", () => {
    expect(classifyRole(false, ["/app/fdash-server", "--fdash-job=1"], "server")).toBe("worker");
    expect(classifyRole(false, ["fdash.exe", '"C:\\a b\\fdash.exe" "--fdash-job=1"'], "server")).toBe(
      "worker",
    );
  });
});

describe("answers", () => {
  const listing = (names: readonly string[], mtimeMs: number, encoding?: string) =>
    answerOf([
      listingAnswer({
        ms: 1,
        bytes: 1,
        encoding,
        value: {
          path: { rootId: "a", segments: [] },
          complete: true,
          entries: names.map((name) => ({
            path: { rootId: "a", segments: [name] },
            displayName: name,
            kind: "file" as const,
            mtimeMs,
            isHidden: false,
          })),
        },
      }),
    ]);

  it("are the same whatever the times and the order of the entries, not when one is missing", () => {
    expect(listing(["x", "y"], 1).digest).toBe(listing(["y", "x"], 2).digest);
    expect(listing(["x"], 1).digest).not.toBe(listing(["x", "y"], 1).digest);
    expect(listing(["x"], 1, "gzip").digest).not.toBe(listing(["x"], 1).digest);
  });

  it("say where they differ", () => {
    expect(difference(answerOf([{ b: 1, a: 1 }]), answerOf([{ a: 2, b: 1 }]))).toContain('got \'[{"a":2');
  });
});

describe("checks of what a job left on disk", () => {
  const scratch = fileURLToPath(new URL("../../../.test-tmp/", import.meta.url));
  const pattern = dataPattern();
  let dir = "";
  beforeAll(async () => {
    await mkdir(scratch, { recursive: true });
    dir = await mkdtemp(join(scratch, "bench-checks-"));
    await writeFolder(join(dir, "source"), 3, 100, pattern);
    await writeFolder(join(dir, "copy"), 3, 100, pattern);
  });
  afterAll(() => rm(dir, { recursive: true, force: true }));

  it("gives every run the same data", () => {
    expect(dataPattern().equals(pattern)).toBe(true);
  });

  it("finds a missing file, another content and what should be gone", async () => {
    await expectSameFolder(join(dir, "source"), join(dir, "copy"));
    await writeFile(join(dir, "copy", "file-1.txt"), "other");
    await expect(expectSameFolder(join(dir, "source"), join(dir, "copy"))).rejects.toThrow(/other content/);
    await rm(join(dir, "copy", "file-1.txt"));
    await expect(expectSameFolder(join(dir, "source"), join(dir, "copy"))).rejects.toThrow(/2 entries/);
    await expect(expectGone(join(dir, "copy"))).rejects.toThrow(/still there/);
    await expectGone(join(dir, "nothing"));
  });

  it("knows the digest of a big file without reading it", async () => {
    const size = pattern.length + 5;
    await writeBigFile(join(dir, "big"), size, pattern);
    await expectContent(join(dir, "big"), patternDigest(pattern, size));
  });
});
