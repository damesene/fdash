import { readFile } from "node:fs/promises";
import { bindgenWasiImports } from "./bindgen-wasi.ts";
import { type CoreModule, webAssembly } from "./webassembly.ts";

/**
 * jco's bindings generator (`js-component-bindgen`, vendored as a WebAssembly component in
 * `@bytecodealliance/jco-transpile`, pinned exactly) run inside the plugin process (ADR-0037). It
 * turns a component into JavaScript glue plus core modules, what `jco transpile` writes to disk,
 * in memory. The generator is instantiated for one call and dropped, so its memory is freed.
 */

/** The bindings of one component. */
export interface Bindings {
  /** The glue module: `export function instantiate(getCoreModule, imports, instantiateCore)`. */
  readonly glue: string;
  /** Core modules by the name the glue asks `getCoreModule` for. */
  readonly coreModules: ReadonlyMap<string, Uint8Array>;
  /** Interfaces the component imports (`fdash:plugin/kv`) and exports (`fdash:plugin/kv@0.5.0`). */
  readonly imports: readonly string[];
  readonly exports: readonly string[];
}

/** Host imports that may suspend and exports that may wait on them (JSPI), `<interface>#<function>`. */
export interface AsyncFunctions {
  readonly imports: readonly string[];
  readonly exports: readonly string[];
}

interface Transpiled {
  readonly files: [string, Uint8Array][];
  readonly imports: string[];
  readonly exports: [string, "function" | "instance"][];
  readonly inputFiles: [string, { readonly offset: number; readonly length: number }][];
}

interface Generator {
  generate(component: Uint8Array, options: Record<string, unknown>): Transpiled;
}

interface GeneratorModule {
  instantiate(
    getCoreModule: (name: string) => Promise<CoreModule>,
    imports: Record<string, Record<string, unknown>>,
  ): Promise<Generator>;
}

/** The vendored generator's folder (not a package export, hence resolved next to its entry). */
function vendorUrl(name: string): URL {
  return new URL(`../vendor/${name}`, import.meta.resolve("@bytecodealliance/jco-transpile"));
}

const GENERATOR = "js-component-bindgen-component";

/**
 * Options of the generator's `generate`, as `jco transpile --instantiation sync --async-mode jspi`
 * sets them; nothing is minified or optimised, no TypeScript or WASI shims are emitted, every core
 * module is a separate file.
 */
function generateOptions(async: AsyncFunctions): Record<string, unknown> {
  return {
    name: "plugin",
    instantiation: { tag: "sync" },
    asyncMode: { tag: "jspi", val: { imports: [...async.imports], exports: [...async.exports] } },
    map: [],
    noTypescript: true,
    noNodejsCompat: true,
    tlaCompat: false,
    base64Cutoff: 0,
    validLiftingOptimization: false,
    tracing: false,
    callTracking: false,
    noComponentErrorWrapping: false,
    noNamespacedExports: false,
    multiMemory: false,
    bindgenEnableWasmExnref: false,
    strict: false,
    perfStringsSkipCopyUtf8Validation: false,
    perfStringsSkipCopyUtf16Validation: false,
    perfSyncFastPath: true,
    flagsAsBigint: false,
    variantsInlineCases: false,
    useNamespaceObjects: false,
    enumValuesScreamingSnakeCase: false,
    optionalResultPayloads: false,
    nominalResources: true,
    asyncImportsMayReturnSync: true,
    typedErrorClasses: true,
    separateInterfaceTypes: true,
    asmjs: false,
    emitConditionalSuspendingWasm: true,
  };
}

/** Generates the bindings of `component`; throws when it is not a valid component. */
export async function generateBindings(component: Uint8Array, async: AsyncFunctions): Promise<Bindings> {
  const module = (await import(vendorUrl(`${GENERATOR}-instantiation.js`).href)) as GeneratorModule;
  const generator = await module.instantiate(
    async (name) => webAssembly.compile(await readFile(vendorUrl(name))),
    bindgenWasiImports(),
  );
  const transpiled = generator.generate(component, generateOptions(async));
  const files = new Map(transpiled.files);
  // Core modules the component embeds unchanged come back as ranges of its bytes.
  for (const [name, range] of transpiled.inputFiles) {
    files.set(name, component.slice(range.offset, range.offset + range.length));
  }
  const glue = files.get("plugin.js");
  if (glue === undefined) throw new Error("The bindings generator produced no glue module");
  files.delete("plugin.js");
  return {
    glue: new TextDecoder().decode(glue),
    coreModules: files,
    imports: transpiled.imports,
    exports: transpiled.exports.map(([name]) => name),
  };
}
