import { join } from "node:path";
import type { TargetSpec } from "./core-target.ts";
import type { Runtime } from "./result-schema.ts";

/** How one core is started, apart from the port the suite chooses. */
export type CoreStart = Omit<Extract<TargetSpec, { kind: "start" }>, "kind" | "port">;

/**
 * The Rust core with some of the plugins as WebAssembly: run by Node (jco), and by another program in
 * Node's place (wasmtime). Beside `rust` with the JavaScript forms of the same plugins (`--javascript-plugins`), they
 * tell the gain of the rewrite from the gain of the runtime; without that option its plugins are those that ship, some
 * of them WebAssembly. Not in a comparison unless asked for.
 */
export const WASM_CORE_IDS = ["rust-wasm-node", "rust-wasm-host"] as const;

/** Where the WebAssembly plugins and what runs them are; which are needed depends on the core. */
export interface WasmPlugins {
  /** Plugin packages, a folder per id, that take the place of the built-in ones of the same id. */
  readonly plugins: string | undefined;
  /** The same as JavaScript, for the cores that run no WebAssembly. */
  readonly javascript: string | undefined;
  /** Started like Node for every plugin process. */
  readonly host: string | undefined;
  /** Where that program keeps compiled plugins; emptied before a start that is to be the first. */
  readonly cache: string | undefined;
}

/** The built-in plugins with the WebAssembly ones in their place, beside the bundle. */
export const wasmPluginsFolder = (bundle: string): string => `${bundle}-wasm-plugins`;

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
export function comparedCore(
  id: string,
  bundle: string,
  rustBinary: string,
  wasm?: WasmPlugins,
): ComparedCore {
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
  const withWasm = (host?: string): CoreStart => {
    if (wasm?.plugins === undefined && wasm?.javascript === undefined)
      throw new Error(`the core '${id}' needs --wasm-plugins or --javascript-plugins`);
    const start = rust(true);
    const extraEnv = { ...start.extraEnv, FDASH_BUILTIN_PLUGINS_DIR: wasmPluginsFolder(bundle) };
    return { ...start, extraEnv: host === undefined ? extraEnv : { ...extraEnv, FDASH_NODE: host } };
  };
  switch (id) {
    case "rust-node-worker":
      return { id, title: "Rust core, Node worker", runtime, start: rust(true, join(bundle, WORKER_ENTRY)) };
    case "rust":
      return { id, title: "Rust core, Rust worker", runtime, start: rust(true) };
    case "rust-unvalidated":
      return { id, title: "Rust core, Rust worker, no response validation", runtime, start: rust(false) };
    case "rust-wasm-node":
      return { id, title: "Rust core, plugins as Wasm in Node", runtime, start: withWasm() };
    case "rust-wasm-host": {
      if (wasm?.host === undefined) throw new Error(`the core '${id}' needs --wasm-host`);
      const start = withWasm(wasm.host);
      return {
        id,
        title: "Rust core, plugins as Wasm in wasmtime",
        runtime,
        start: wasm.cache === undefined ? start : { ...start, compiledPlugins: wasm.cache },
      };
    }
    default:
      throw new Error(`--cores takes ${[...CORE_IDS, ...WASM_CORE_IDS].join(", ")}, got '${id}'`);
  }
}
