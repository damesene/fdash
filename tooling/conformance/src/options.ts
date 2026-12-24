import { parseArgs } from "node:util";

type CoreKind = "node" | "rust";

/** Which core the suite runs against. */
export interface ConformanceTarget {
  readonly core: CoreKind;
  /** The job worker, when it is another core's: the Rust worker runs under the Node server too. */
  readonly worker: CoreKind;
}

export interface ConformanceOptions {
  readonly target: ConformanceTarget;
  /** What Vitest gets as it is: files to run, `-t <name>`. */
  readonly vitestArgs: readonly string[];
}

const USAGE =
  "Usage: pnpm test:conformance [--core node|rust] [--worker node|rust] [files or Vitest options after --]";

function coreKind(option: string, value: string): CoreKind {
  if (value === "node" || value === "rust") return value;
  throw new Error(`--${option} must be node or rust, got '${value}'\n${USAGE}`);
}

/** The command line of `pnpm test:conformance`; throws an `Error` with the usage when it is wrong. */
export function parseOptions(argv: readonly string[]): ConformanceOptions {
  const { values, positionals } = parseArgs({
    args: [...argv],
    options: { core: { type: "string", default: "node" }, worker: { type: "string" } },
    allowPositionals: true,
  });
  const core = coreKind("core", values.core);
  const worker = values.worker === undefined ? core : coreKind("worker", values.worker);
  if (core === "rust" && worker === "node") {
    throw new Error(`The Rust core has its worker in its own executable\n${USAGE}`);
  }
  return { target: { core, worker }, vitestArgs: positionals };
}
