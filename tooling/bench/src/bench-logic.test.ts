import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { MemoryField } from "./memory-measures.ts";
import { parseCommand } from "./options.ts";
import { pluginForms } from "./plugin-forms.ts";
import { classifyRole } from "./process-tree.ts";
import { renderComparison, renderSummary } from "./report.ts";
import { memoryOf } from "./resource-monitor.ts";
import { type BenchResult, RESULT_SCHEMA_VERSION, type Runtime } from "./result-schema.ts";
import { metricsOf } from "./runner.ts";
import { summarize } from "./stats.ts";
import { windowsSnapshot } from "./windows-process-tree.ts";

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
    expect(classifyRole(false, ["/opt/fdash/wasm-host", "--fdash-plugin=checksum"], "server")).toBe(
      "plugin-host",
    );
    expect(classifyRole(false, ["/opt/fdash/bin/fdash-worker", "--job"], "server")).toBe("fdash-worker");
    expect(classifyRole(false, [], "server")).toBe("starting-or-exiting");
  });
});

describe("windowsSnapshot", () => {
  it("names roles by the parent and sums the private memory per role, never as PSS", () => {
    const row = (pid: number, ppid: number, app: string) => ({
      pid,
      ppid,
      image: "node.exe",
      commandLine: `"C:\\Program Files\\node.exe" C:\\fdash\\apps\\${app}\\dist\\main.js`,
      cpuMs: 10,
      privateWorkingSetKiB: 1_000,
      privateBytesKiB: 2_000,
    });
    const snapshot = windowsSnapshot(1, {
      totalCpuMs: 500,
      // The sandbox is listed before its parent.
      processes: [row(9, 7, "plugin-host"), row(1, 0, "server"), row(7, 1, "worker"), row(8, 1, "worker")],
    });
    expect(snapshot.totalCpuMs).toBe(500);
    expect(memoryOf(snapshot)).toEqual({
      processes: 4,
      privateWorkingSetKiB: 4_000,
      privateBytesKiB: 8_000,
      byRole: {
        "plugin-sandbox": { processes: 1, privateWorkingSetKiB: 1_000, privateBytesKiB: 2_000 },
        server: { processes: 1, privateWorkingSetKiB: 1_000, privateBytesKiB: 2_000 },
        worker: { processes: 2, privateWorkingSetKiB: 2_000, privateBytesKiB: 4_000 },
      },
    });
  });
});

describe("parseCommand", () => {
  it("measures the Rust core by default, and the Node core as it ships or its tsc output on request", () => {
    const options = (...argv: string[]) => {
      const command = parseCommand(argv, "/repo");
      if (command.kind !== "run") throw new Error("expected a run command");
      return command.options;
    };
    const rust = options("--work-dir", "/work");
    expect(rust).toMatchObject({ runtime: "rust-release", label: "rust", buildsRust: true });
    // The executable of cargo's folder runs with the plugins and their host as they ship.
    const staged = join(resolve("/work"), "runtime");
    expect(rust.target).toMatchObject({ kind: "start", cwd: staged, extraEnv: { FDASH_APP_DIR: staged } });
    const bundle = options("--core", "node", "--work-dir", "/work");
    expect(bundle).toMatchObject({ label: "node", buildsRust: false });
    expect(bundle.runtime).toBe("bundle");
    expect(bundle.target).toMatchObject({ kind: "start", cwd: join(resolve("/work"), "runtime") });
    const tsc = options("--core", "node", "--runtime", "tsc");
    expect(tsc.runtime).toBe("tsc");
    expect(tsc.target).toMatchObject({ kind: "start", cwd: "/repo" });
    expect(options("--command", "target/fdash-server").runtime).toBe("command");
    expect(() => options("--core", "node", "--runtime", "dist")).toThrow(/bundle or tsc/);
    expect(() => options("--runtime", "tsc", "--command", "x")).toThrow(/cannot be combined/);
    expect(() => options("--runtime", "tsc")).toThrow(/belongs to --core node/);
  });

  it("starts a core by default and attaches with --url and two roots", () => {
    const run = parseCommand(["--smoke"], "/repo");
    expect(run.kind === "run" && run.options.target).toMatchObject({
      kind: "start",
      port: 18084,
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

function result(
  label: string,
  ms: number,
  kib: number,
  { field = "pssKiB", runtime = "bundle" }: { field?: MemoryField; runtime?: Runtime | undefined } = {},
): BenchResult {
  const snapshot = { [field]: kib, processes: 1, byRole: { server: { [field]: kib, processes: 1 } } };
  return {
    schema: RESULT_SCHEMA_VERSION,
    startedAt: "2026-12-23T00:00:00.000Z",
    finishedAt: "2026-12-23T00:01:00.000Z",
    mode: "full",
    core: { label, build: "1.0.0", baseUrl: "http://127.0.0.1:18084", runtime },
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
    expect(table).not.toMatch(/Different runtimes|not comparable/);
  });

  it("says when the two runs measured different runtimes, also one that is not recorded", () => {
    const bundle = result("node", 100, 1024);
    expect(renderComparison(result("node", 300, 1024, { runtime: "tsc" }), bundle)).toContain(
      "Different runtimes: A measured the unbundled `tsc` output, B measured the shipped bundle.",
    );
    const { runtime: _, ...core } = bundle.core;
    expect(renderComparison({ ...bundle, core }, bundle)).toContain(
      "A measured a runtime the result does not name",
    );
  });

  it("says when the plugins of the two had other forms, also when one does not tell", () => {
    const ran = (plugins: BenchResult["core"]["plugins"]) => {
      const one = result("rust", 100, 1024);
      return plugins === undefined ? one : { ...one, core: { ...one.core, plugins } };
    };
    const wasm = ran({ checksum: "wasm", renditions: "javascript" });
    const before = ran({ checksum: "javascript", renditions: "javascript" });
    expect(renderComparison(before, wasm)).toContain(
      "Different forms of plugins: A has checksum, renditions in JavaScript. " +
        "B has checksum in WebAssembly; renditions in JavaScript.",
    );
    expect(renderComparison(ran(undefined), wasm)).toContain(
      "A has plugins whose form the result does not name",
    );
    expect(renderComparison(wasm, wasm)).not.toContain("forms of plugins");
    expect(renderSummary(wasm)).toContain("Plugins: checksum in WebAssembly; renditions in JavaScript.");
  });

  it("never sets the memory of Linux against that of Windows", () => {
    const linux = result("node", 100, 102_400);
    const windows = result("node", 100, 51_200, { field: "privateWorkingSetKiB" });
    const table = renderComparison(linux, windows);
    expect(table).toContain("Memory is not comparable: A has the PSS (Linux), B the private working set");
    expect(table).toContain("| list-small | peak PSS (MiB) | 100 | - | - |");
    expect(table).toContain("| list-small | peak private working set (MiB) | - | 50.0 | - |");
  });
});

it("reads the form of the plugins a core will run from their manifests", async () => {
  const repo = fileURLToPath(new URL("../../../", import.meta.url));
  const start = { kind: "start" as const, command: [], cwd: repo, port: 1, extraEnv: {} };
  const forms = await pluginForms(start);
  expect(forms).toMatchObject({ checksum: "wasm" });
  // A plugin of pages alone runs no code in the core.
  expect(forms).not.toHaveProperty("text-viewer");
  const folder = join(repo, "tooling/conformance/plugins");
  const chosen = await pluginForms({ ...start, extraEnv: { FDASH_BUILTIN_PLUGINS_DIR: folder } });
  expect(chosen).toMatchObject({ tasks: "javascript" });
  expect(await pluginForms({ kind: "attach", origin: "http://h:1", pid: undefined })).toBeUndefined();
});
