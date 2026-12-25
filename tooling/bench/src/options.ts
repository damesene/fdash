import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { coreKind } from "@fdash-app/dev/repository-core";
import { releaseExecutable } from "../../rust/build-release.mjs";
import type { BenchRoot, TargetSpec } from "./core-target.ts";
import {
  CORE_IDS,
  type CoreStart,
  comparedCore,
  nodeCore,
  WASM_CORE_IDS,
  type WasmPlugins,
} from "./cores.ts";
import type { Runtime } from "./result-schema.ts";

/** Sizes of the scenarios' data. */
export interface Sizes {
  readonly listSmall: number;
  readonly listLarge: number;
  readonly pageLimit: number;
  readonly smallFiles: number;
  readonly smallFileBytes: number;
  readonly bigCopyBytes: number;
  readonly bigReadBytes: number;
  readonly uploadBytes: number;
  readonly manyJobs: number;
  /** Photos of 12 megapixels without a thumbnail of their own; the other pictures follow from it. */
  readonly photos: number;
  /** Entries of the archive that is only listed. */
  readonly zipEntries: number;
  /** Files packed into an archive and unpacked from one. */
  readonly packFiles: number;
  readonly packFileBytes: number;
}

export interface Repeats {
  readonly warmup: number;
  readonly repetitions: number;
  /** Repetitions of the scenarios that move gigabytes or start hundreds of jobs. */
  readonly heavyRepetitions: number;
  readonly coldStarts: number;
  /** Starts of the job worker alone, which take a fraction of a second. */
  readonly workerStarts: number;
  /** Further repetitions, sampled but left out of the metrics, while no sample saw `Scenario.mustSee`. */
  readonly unseenRetries: number;
  /** Wait after the last repetition before the "after" memory snapshot. */
  readonly settleMs: number;
}

const GIB = 1024 * 1024 * 1024;
const MIB = 1024 * 1024;

const FULL_SIZES: Sizes = {
  listSmall: 10_000,
  listLarge: 100_000,
  pageLimit: 1_000,
  smallFiles: 10_000,
  smallFileBytes: 1024,
  bigCopyBytes: 2 * GIB,
  bigReadBytes: GIB,
  uploadBytes: 512 * MIB,
  manyJobs: 200,
  photos: 8,
  zipEntries: 50_000,
  packFiles: 5_000,
  packFileBytes: 64 * 1024,
};

/** Tiny sizes for the smoke test (`--smoke`): every scenario runs once, in seconds. */
const SMOKE_SIZES: Sizes = {
  listSmall: 100,
  listLarge: 300,
  pageLimit: 50,
  smallFiles: 50,
  smallFileBytes: 512,
  bigCopyBytes: 4 * MIB,
  bigReadBytes: 2 * MIB,
  uploadBytes: 2 * MIB,
  manyJobs: 5,
  photos: 1,
  zipEntries: 300,
  packFiles: 20,
  packFileBytes: 4096,
};

export interface BenchOptions {
  readonly mode: "full" | "smoke";
  readonly sizes: Sizes;
  readonly repeats: Repeats;
  readonly target: TargetSpec;
  readonly runtime: Runtime;
  /** Where the runtime bundle is built before the first start; undefined when there is nothing to build. */
  readonly bundleInto: string | undefined;
  /** Whether the release build of the Rust core is made before the first start. */
  readonly buildsRust: boolean;
  /** Roots of an attached core; a started core gets roots under `workDir`. */
  readonly attachedRoots: readonly BenchRoot[] | undefined;
  readonly workDir: string;
  readonly outDir: string;
  readonly label: string;
  readonly only: ReadonlySet<string> | undefined;
  readonly keep: boolean;
}

/** One comparison: every core in turn, for several rounds (`matrix.ts`). */
export interface MatrixOptions {
  /** What every run does; its target, label and runtime come from the core. */
  readonly run: BenchOptions;
  readonly port: number;
  readonly cores: readonly string[];
  readonly rounds: number;
  /** A release build of the Rust core; undefined: built first. */
  readonly rustBinary: string | undefined;
  /** Plugins as WebAssembly, for the cores that run them (`WASM_CORE_IDS`). */
  readonly wasm: WasmPlugins;
}

export type Command =
  | { readonly kind: "matrix"; readonly options: MatrixOptions }
  | { readonly kind: "run"; readonly options: BenchOptions }
  | { readonly kind: "compare"; readonly files: readonly [string, string] };

export const USAGE = `Usage:
  pnpm bench:core [--smoke] [--core rust|node] [--label name] [--reps N] [--warmup N] [--only id,id] [--keep]
                  [--port 18084] [--work-dir dir] [--out-dir dir]
  pnpm bench:core --core node [--runtime bundle|tsc] ...
  pnpm bench:core --command "<core argv>" ...
  pnpm bench:core --url http://host:port --root a=/dir --root b=/dir [--pid N] ...
  pnpm bench:core --compare a.json b.json
  pnpm bench:core --matrix [--cores ${CORE_IDS.join(",")}] [--rounds N] [--rust-binary file] [--smoke] ...
                  [--javascript-plugins dir] [--wasm-plugins dir] [--wasm-host file] [--wasm-cache dir]   for ${WASM_CORE_IDS.join(", ")}`;

function integer(value: string | undefined, fallback: number, name: string): number {
  if (value === undefined) return fallback;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 0)
    throw new Error(`--${name} must be a whole number, got '${value}'`);
  return parsed;
}

function parseRoots(values: readonly string[]): BenchRoot[] {
  return values.map((value) => {
    const [id, dir] = value.split("=", 2);
    if (id === undefined || dir === undefined || id === "" || dir === "") {
      throw new Error(`--root must look like id=/dir, got '${value}'`);
    }
    return { id, dir: resolve(dir) };
  });
}

/** The core of the repository runs as it ships, but for the Node core with `--runtime tsc`: the compiler's output. */
function parseRuntime(values: { core?: string; runtime?: string; command?: string; url?: string }): Runtime {
  const { core, runtime, command, url } = values;
  if ((core ?? runtime) !== undefined && (command ?? url) !== undefined)
    throw new Error(
      "--core and --runtime choose a core of the repository; they cannot be combined with --command or --url",
    );
  if (url !== undefined) return "attached";
  if (command !== undefined) return "command";
  if (coreKind("--core", core) === "rust") {
    if (runtime !== undefined) throw new Error("--runtime belongs to --core node");
    return "rust-release";
  }
  if (runtime !== undefined && runtime !== "bundle" && runtime !== "tsc")
    throw new Error(`--runtime must be bundle or tsc, got '${runtime}'`);
  return runtime ?? "bundle";
}

/** Parses the command line; `repo` is the repository root (defaults are relative to it). */
export function parseCommand(argv: readonly string[], repo: string): Command {
  const { values, positionals } = parseArgs({
    args: [...argv],
    allowPositionals: true,
    options: {
      smoke: { type: "boolean" },
      compare: { type: "boolean" },
      label: { type: "string" },
      reps: { type: "string" },
      warmup: { type: "string" },
      only: { type: "string" },
      keep: { type: "boolean" },
      core: { type: "string" },
      command: { type: "string" },
      runtime: { type: "string" },
      port: { type: "string" },
      matrix: { type: "boolean" },
      cores: { type: "string" },
      rounds: { type: "string" },
      "rust-binary": { type: "string" },
      "javascript-plugins": { type: "string" },
      "wasm-plugins": { type: "string" },
      "wasm-host": { type: "string" },
      "wasm-cache": { type: "string" },
      url: { type: "string" },
      pid: { type: "string" },
      root: { type: "string", multiple: true },
      "work-dir": { type: "string" },
      "out-dir": { type: "string" },
    },
  });
  if (values.compare === true) {
    const [a, b] = positionals;
    if (a === undefined || b === undefined) throw new Error(USAGE);
    return { kind: "compare", files: [resolve(a), resolve(b)] };
  }
  const smoke = values.smoke === true;
  const matrix = values.matrix === true;
  const wasmOptions = [
    values["wasm-plugins"],
    values["javascript-plugins"],
    values["wasm-host"],
    values["wasm-cache"],
  ];
  const matrixOnly = [values.cores, values.rounds, values["rust-binary"], ...wasmOptions];
  if (!matrix && matrixOnly.some((value) => value !== undefined))
    throw new Error("--cores, --rounds, --rust-binary, --javascript-plugins and --wasm-* belong to --matrix");
  if (
    matrix &&
    [values.core, values.command, values.url, values.runtime, values.label].some(
      (value) => value !== undefined,
    )
  )
    throw new Error(
      "--matrix chooses the cores with --cores, not with --core, --command, --url, --runtime or --label",
    );
  // The rounds repeat every scenario too.
  const matrixReps = matrix && !smoke ? 3 : undefined;
  const reps = values.reps === undefined ? matrixReps : integer(values.reps, 1, "reps");
  const repeats: Repeats = {
    warmup: integer(values.warmup, smoke ? 0 : 1, "warmup"),
    repetitions: reps ?? (smoke ? 1 : 5),
    heavyRepetitions: reps ?? (smoke ? 1 : 3),
    coldStarts: reps ?? (smoke ? 1 : 5),
    workerStarts: smoke ? 1 : 20,
    unseenRetries: smoke ? 20 : 0,
    settleMs: smoke ? 100 : 1000,
  };
  const attachedRoots = values.url === undefined ? undefined : parseRoots(values.root ?? []);
  if (attachedRoots !== undefined && attachedRoots.length < 2) {
    throw new Error("--url needs two --root id=/dir options: the folders of two writable roots of that core");
  }
  const runtime = parseRuntime(values);
  const workDir = resolve(values["work-dir"] ?? `${repo}/.test-tmp/bench/work`);
  const bundleDir = join(workDir, "runtime");
  const port = integer(values.port, 18084, "port");
  const start = (): CoreStart => {
    if (values.command !== undefined)
      return { command: values.command.split(/\s+/).filter(Boolean), cwd: repo, extraEnv: {} };
    if (runtime === "rust-release") return comparedCore("rust", bundleDir, releaseExecutable(repo)).start;
    return nodeCore(runtime === "bundle" ? bundleDir : repo);
  };
  const target: TargetSpec =
    values.url === undefined
      ? { kind: "start", ...start(), port }
      : {
          kind: "attach",
          origin: values.url,
          pid: values.pid === undefined ? undefined : integer(values.pid, 0, "pid"),
        };
  const options: BenchOptions = {
    mode: smoke ? "smoke" : "full",
    sizes: smoke ? SMOKE_SIZES : FULL_SIZES,
    repeats,
    target,
    runtime,
    bundleInto: runtime === "bundle" || runtime === "rust-release" ? bundleDir : undefined,
    buildsRust: runtime === "rust-release",
    attachedRoots,
    workDir,
    outDir: resolve(values["out-dir"] ?? `${repo}/.test-tmp/bench`),
    label: values.label ?? (runtime === "rust-release" ? "rust" : "node"),
    only: values.only === undefined ? undefined : new Set(values.only.split(",")),
    keep: values.keep === true,
  };
  if (!matrix) return { kind: "run", options };
  const cores = values.cores?.split(",") ?? CORE_IDS;
  const rustBinary = values["rust-binary"] === undefined ? undefined : resolve(values["rust-binary"]);
  // As many rounds as cores: each runs once at every place in the order.
  const rounds = integer(values.rounds, smoke ? 1 : cores.length, "rounds");
  const [plugins, javascript, host, cache] = wasmOptions.map((value) =>
    value === undefined ? undefined : resolve(value),
  );
  return {
    kind: "matrix",
    options: { run: options, port, cores, rounds, rustBinary, wasm: { plugins, javascript, host, cache } },
  };
}
