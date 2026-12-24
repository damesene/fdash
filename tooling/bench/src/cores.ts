import { join } from "node:path";
import type { TargetSpec } from "./core-target.ts";
import type { Runtime } from "./result-schema.ts";

/** How one core is started, apart from the port the suite chooses. */
export type CoreStart = Omit<Extract<TargetSpec, { kind: "start" }>, "kind" | "port">;

/** One core of a comparison (`--matrix`). */
export interface ComparedCore {
  readonly id: string;
  readonly title: string;
  readonly runtime: Runtime;
  readonly start: CoreStart;
}

/**
 * The cores of a comparison, in the order they are compared: the first is what the others are
 * measured against. Response validation is on in both cores but for the last one, because the Node
 * core always validates (ADR-0040, 7).
 */
export const CORE_IDS = ["node", "rust-node-worker", "rust", "rust-unvalidated"] as const;

const WORKER_ENTRY = "apps/worker/dist/main.js";

/** The Node core whose compiled or bundled entries lie below `folder`. */
export function nodeCore(folder: string): CoreStart {
  return {
    // An argv, never a text to split: the path of Node may hold spaces (`C:\Program Files`).
    command: [process.execPath, "apps/server/dist/main.js"],
    worker: [process.execPath, join(folder, WORKER_ENTRY)],
    cwd: folder,
    extraEnv: {},
  };
}

/**
 * A core by its id. `bundle` holds the Node core as it ships; the Rust core takes the plugins, the
 * plugin host and the Node worker from the same folder, and runs them with the same Node.
 */
export function comparedCore(id: string, bundle: string, rustBinary: string): ComparedCore {
  const node = nodeCore(bundle);
  if (id === "node") return { id, title: "Node core", runtime: "bundle", start: node };
  const rust = (validated: boolean, worker?: string): CoreStart => ({
    command: [rustBinary],
    worker: worker === undefined ? [rustBinary] : [process.execPath, worker],
    cwd: bundle,
    extraEnv: {
      FDASH_APP_DIR: bundle,
      FDASH_NODE: process.execPath,
      FDASH_VALIDATE_RESPONSES: validated ? "1" : "0",
      ...(worker === undefined ? {} : { FDASH_WORKER_ENTRY: worker }),
    },
  });
  const runtime = "rust-release";
  switch (id) {
    case "rust-node-worker":
      return { id, title: "Rust core, Node worker", runtime, start: rust(true, join(bundle, WORKER_ENTRY)) };
    case "rust":
      return { id, title: "Rust core, Rust worker", runtime, start: rust(true) };
    case "rust-unvalidated":
      return { id, title: "Rust core, Rust worker, no response validation", runtime, start: rust(false) };
    default:
      throw new Error(`--cores takes ${CORE_IDS.join(", ")}, got '${id}'`);
  }
}
