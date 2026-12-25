import { resolve } from "node:path";
import { parseArgs } from "node:util";

/** What the suite runs against: the debug build of the repository unless told otherwise. */
export interface ConformanceTarget {
  /** What runs plugins instead of the Node of the suite. */
  readonly node?: { readonly path: string; readonly libraries?: string };
  /** The executable of the core instead of cargo's debug build. */
  readonly executable?: string;
}

export interface ConformanceOptions {
  readonly target: ConformanceTarget;
  /** Whether the cases with bad disks and killed processes run (`src/fault-cases`) instead of the others. */
  readonly faults: boolean;
  /** Whether the case of the plugin made from the template, which takes minutes, is left out (`pnpm check`). */
  readonly withoutTemplate: boolean;
  /** What Vitest gets as it is: files to run, `-t <name>`. */
  readonly vitestArgs: readonly string[];
}

export const USAGE =
  "Usage: pnpm test:conformance [--node <executable>] [--packaged <resources folder>] [--faults] [--without-template] [files or Vitest options after --]";

/** The core and the Node of a packaged desktop app, by its `resources` folder. */
function packagedApp(resources: string): ConformanceTarget {
  const file = (folder: string, name: string) =>
    resolve(resources, folder, process.platform === "win32" ? `${name}.exe` : name);
  const node = { path: file("node", "node"), libraries: resolve(resources, "node", "lib") };
  return { node, executable: file("core", "fdash-server") };
}

/** Whether every case runs that uses a part of the API, so none may be left out (`api-coverage/`). */
export const isComplete = ({ faults, vitestArgs }: ConformanceOptions) => !faults && vitestArgs.length === 0;

/** The command line of `pnpm test:conformance`; throws an `Error` with the usage when it is wrong. */
export function parseOptions(argv: readonly string[]): ConformanceOptions {
  const { values, positionals } = parseArgs({
    args: [...argv],
    options: {
      node: { type: "string" },
      faults: { type: "boolean", default: false },
      packaged: { type: "string" },
      "without-template": { type: "boolean", default: false },
    },
    allowPositionals: true,
  });
  const withoutTemplate = values["without-template"];
  if (values.packaged !== undefined) {
    if (values.faults) throw new Error("A packaged app has no worker with --faults");
    return { target: packagedApp(values.packaged), faults: false, withoutTemplate, vitestArgs: positionals };
  }
  const target = values.node === undefined ? {} : { node: { path: resolve(values.node) } };
  return { target, faults: values.faults, withoutTemplate, vitestArgs: positionals };
}
