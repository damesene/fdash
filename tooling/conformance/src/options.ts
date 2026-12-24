import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { type CoreKind, coreKind } from "@fdash-app/dev/repository-core";

/** Which core the suite runs against. */
export interface ConformanceTarget {
  readonly core: CoreKind;
  /** The job worker, when it is another core's: each worker runs under each server. */
  readonly worker: CoreKind;
  /** What runs plugins and the Node core instead of the Node of the suite. */
  readonly node?: { readonly path: string; readonly libraries?: string };
  /** The executable of the Rust core instead of cargo's debug build. */
  readonly executable?: string;
}

export interface ConformanceOptions {
  readonly target: ConformanceTarget;
  /** Whether the cases with bad disks and killed processes run (`src/fault-cases`) instead of the others. */
  readonly faults: boolean;
  /** What Vitest gets as it is: files to run, `-t <name>`. */
  readonly vitestArgs: readonly string[];
}

export const USAGE =
  "Usage: pnpm test:conformance [--core rust|node] [--worker rust|node] [--node <executable>] [--packaged <resources folder>] [--faults] [files or Vitest options after --]";

/** The Rust core and the Node of a packaged desktop app, by its `resources` folder. */
function packagedApp(resources: string): ConformanceTarget {
  const file = (folder: string, name: string) =>
    resolve(resources, folder, process.platform === "win32" ? `${name}.exe` : name);
  const node = { path: file("node", "node"), libraries: resolve(resources, "node", "lib") };
  return { core: "rust", worker: "rust", node, executable: file("core", "fdash-server") };
}

/** The command line of `pnpm test:conformance`; throws an `Error` with the usage when it is wrong. */
export function parseOptions(argv: readonly string[]): ConformanceOptions {
  const { values, positionals } = parseArgs({
    args: [...argv],
    options: {
      core: { type: "string" },
      worker: { type: "string" },
      node: { type: "string" },
      faults: { type: "boolean", default: false },
      packaged: { type: "string" },
    },
    allowPositionals: true,
  });
  if (values.packaged !== undefined) {
    if (values.faults) throw new Error("A packaged app has no worker with --faults");
    return { target: packagedApp(values.packaged), faults: false, vitestArgs: positionals };
  }
  const core = coreKind("--core", values.core);
  const worker = values.worker === undefined ? core : coreKind("--worker", values.worker);
  const node = values.node === undefined ? {} : { node: { path: resolve(values.node) } };
  return { target: { core, worker, ...node }, faults: values.faults, vitestArgs: positionals };
}
