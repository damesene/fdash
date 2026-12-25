import type { TargetSpec } from "./core-target.ts";
import type { Runtime } from "./result-schema.ts";

/** How one core is started, apart from the port the suite chooses. */
export type CoreStart = Omit<Extract<TargetSpec, { kind: "start" }>, "kind" | "port">;

/**
 * The Rust core with plugins as WebAssembly, beside `rust` with the JavaScript forms of the same plugins
 * (`--javascript-plugins`); without that option `rust` has the plugins that ship, some of them WebAssembly.
 * Not in a comparison unless asked for.
 */
export const WASM_CORE_ID = "rust-wasm";

/** Where the two forms of the plugins are; at least one is needed. */
export interface WasmPlugins {
  /** Plugin packages, a folder per id, that take the place of the built-in ones of the same id. */
  readonly plugins: string | undefined;
  /** The same as JavaScript, for the other cores. */
  readonly javascript: string | undefined;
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
 * measured against. The last one leaves out the validation of responses (ADR-0040, 7).
 */
export const CORE_IDS = ["rust", "rust-unvalidated"] as const;

/** A core by its id. `bundle` holds the plugins and their host as they ship. */
export function comparedCore(
  id: string,
  bundle: string,
  rustBinary: string,
  wasm?: WasmPlugins,
): ComparedCore {
  const rust = (validated: boolean): CoreStart => ({
    command: [rustBinary],
    worker: [rustBinary],
    cwd: bundle,
    extraEnv: {
      FDASH_APP_DIR: bundle,
      FDASH_NODE: process.execPath,
      FDASH_VALIDATE_RESPONSES: validated ? "1" : "0",
    },
  });
  const runtime = "rust-release";
  const withWasm = (): CoreStart => {
    if (wasm?.plugins === undefined && wasm?.javascript === undefined)
      throw new Error(`the core '${id}' needs --wasm-plugins or --javascript-plugins`);
    const start = rust(true);
    return {
      ...start,
      extraEnv: { ...start.extraEnv, FDASH_BUILTIN_PLUGINS_DIR: wasmPluginsFolder(bundle) },
    };
  };
  switch (id) {
    case "rust":
      return { id, title: "Rust core", runtime, start: rust(true) };
    case "rust-unvalidated":
      return { id, title: "Rust core, no response validation", runtime, start: rust(false) };
    case WASM_CORE_ID:
      return { id, title: "Rust core, plugins as WebAssembly", runtime, start: withWasm() };
    default:
      throw new Error(`--cores takes ${[...CORE_IDS, WASM_CORE_ID].join(", ")}, got '${id}'`);
  }
}
