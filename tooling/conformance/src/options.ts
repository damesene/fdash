import { createRequire } from "node:module";
import { resolve } from "node:path";
import { parseArgs } from "node:util";

type CoreKind = "node" | "rust";

/** Which core the suite runs against. */
export interface ConformanceTarget {
  readonly core: CoreKind;
  /** The job worker, when it is another core's: each worker runs under each server. */
  readonly worker: CoreKind;
  /** What runs plugins and the Node core instead of the Node of the suite. */
  readonly node?: { readonly path: string; readonly electron: boolean };
}

export interface ConformanceOptions {
  readonly target: ConformanceTarget;
  /** Whether the cases with bad disks and killed processes run (`src/fault-cases`) instead of the others. */
  readonly faults: boolean;
  /** What Vitest gets as it is: files to run, `-t <name>`. */
  readonly vitestArgs: readonly string[];
}

const USAGE =
  "Usage: pnpm test:conformance [--core node|rust] [--worker node|rust] [--node electron|<executable>] [--faults] [files or Vitest options after --]";

function coreKind(option: string, value: string): CoreKind {
  if (value === "node" || value === "rust") return value;
  throw new Error(`--${option} must be node or rust, got '${value}'\n${USAGE}`);
}

/** `electron` is the one the desktop app ships, as it runs plugins there. */
function nodeRuntime(value: string): { readonly path: string; readonly electron: boolean } {
  if (value !== "electron") return { path: resolve(value), electron: false };
  const desktop = createRequire(new URL("../../../apps/desktop/package.json", import.meta.url));
  return { path: desktop("electron") as string, electron: true };
}

/** The command line of `pnpm test:conformance`; throws an `Error` with the usage when it is wrong. */
export function parseOptions(argv: readonly string[]): ConformanceOptions {
  const { values, positionals } = parseArgs({
    args: [...argv],
    options: {
      core: { type: "string", default: "node" },
      worker: { type: "string" },
      node: { type: "string" },
      faults: { type: "boolean", default: false },
    },
    allowPositionals: true,
  });
  const core = coreKind("core", values.core);
  const worker = values.worker === undefined ? core : coreKind("worker", values.worker);
  const node = values.node === undefined ? {} : { node: nodeRuntime(values.node) };
  return { target: { core, worker, ...node }, faults: values.faults, vitestArgs: positionals };
}
