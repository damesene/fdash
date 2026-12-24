import { type PluginModule, pluginRuntime } from "@fdash-app/contracts";
import { messageOf, PluginCallError, pluginErrorOf } from "../plugin-errors.ts";
import { type Bindings, generateBindings } from "./bindgen.ts";
import { ComponentValueError, fromComponent, toComponent } from "./component-values.ts";
import { type CoreModule, webAssembly } from "./webassembly.ts";

/**
 * The WebAssembly component loader (OQ-6, ADR-0023, ADR-0037): turns a plugin's `.wasm` component
 * into the same `PluginModule` a JavaScript plugin's server entry exports, so `PluginProcess`, the
 * handshake and the JSON-RPC interface are the same for both and the core cannot tell them apart.
 *
 * The component's bindings are generated in this process from its bytes (jco's generator, see
 * `bindgen.ts`), its glue is imported as a module and its core modules are compiled; `create`
 * instantiates it with the host imports. The functions of the WIT are `async func` (ADR-0042): the
 * calls of an instance run side by side, each giving way to the others while a host request is
 * pending. A component built from the WIT before that has synchronous functions; the glue runs those
 * with JSPI, one export at a time.
 */

const PACKAGE = pluginRuntime.PLUGIN_RUNTIME_PACKAGE;
const VERSION = pluginRuntime.PLUGIN_RUNTIME_VERSION;
const PLUGIN_ERROR: pluginRuntime.ComponentType = { ref: "PluginError" };

type ComponentFunction = pluginRuntime.ComponentFunction;
type AnyFunction = (...args: unknown[]) => unknown;
type Instance = Record<string, Record<string, AnyFunction> | undefined>;
type Instantiate = (
  getCoreModule: (name: string) => CoreModule,
  imports: Record<string, Record<string, AnyFunction>>,
) => Instance;

export interface WasmPluginOptions {
  /**
   * The component trapped (a Rust panic, `unreachable`, an out-of-bounds access): its instance is
   * unusable. The plugin process ends, as for a JavaScript plugin's uncaught error.
   */
  readonly onTrap: (error: Error) => void;
}

const witName = (fn: ComponentFunction) => `${PACKAGE}/${fn.interface}@${VERSION}#${fn.wit}`;
const interfaceKey = (fn: ComponentFunction) => `${PACKAGE}/${fn.interface}`;
/** The member of `PluginHostImports` and `PluginGuestExports`: the method's interface part. */
const memberKey = (fn: ComponentFunction) => fn.method.slice(0, fn.method.indexOf("."));

/** Every host request may suspend; one-way imports never do. Every export may wait on one. */
const ASYNC_FUNCTIONS = {
  imports: pluginRuntime.COMPONENT_IMPORTS.filter((fn) => fn.result !== null).map(witName),
  exports: pluginRuntime.COMPONENT_EXPORTS.map(witName),
};

/** Loads a component; fails with a message for the plugin's author when it cannot run here. */
export async function loadWasmPlugin(
  component: Uint8Array,
  options: WasmPluginOptions,
): Promise<PluginModule> {
  let bindings: Bindings;
  try {
    bindings = await generateBindings(component, ASYNC_FUNCTIONS);
  } catch (error) {
    throw new Error(`The file is not a valid WebAssembly component: ${messageOf(error)}`);
  }
  checkWorld(bindings);
  const coreModules = new Map<string, CoreModule>();
  for (const [name, bytes] of bindings.coreModules) coreModules.set(name, await webAssembly.compile(bytes));
  const glue = (await import(
    `data:text/javascript;base64,${Buffer.from(bindings.glue).toString("base64")}`
  )) as {
    instantiate: Instantiate;
  };
  return {
    create(host) {
      const instance = glue.instantiate(
        (name) => {
          const module = coreModules.get(name);
          if (module === undefined) throw new Error(`The component's core module ${name} is missing`);
          return module;
        },
        componentImports(host as unknown as Record<string, Record<string, AnyFunction>>),
      );
      return guestExports(instance, options) as unknown as ReturnType<PluginModule["create"]>;
    },
  };
}

/** The component targets this host's package version and imports nothing but its interfaces. */
function checkWorld(bindings: Bindings): void {
  const foreign = bindings.imports.filter((name) => !name.startsWith(`${PACKAGE}/`));
  if (foreign.length > 0) {
    throw new Error(
      `The component imports interfaces fdash does not offer: ${foreign.join(", ")} (build for wasm32-unknown-unknown, without WASI)`,
    );
  }
  const ours = bindings.exports.filter((name) => name.startsWith(`${PACKAGE}/`));
  const other = ours.filter((name) => !name.endsWith(`@${VERSION}`));
  if (other.length > 0 || !ours.includes(`${PACKAGE}/lifecycle@${VERSION}`)) {
    throw new Error(
      `The component must export ${PACKAGE}/lifecycle@${VERSION} and only interfaces of ${PACKAGE}@${VERSION}; it exports ${ours.join(", ") || "none of them"}`,
    );
  }
}

/** The host imports in the component's form, by interface (`fdash:plugin/kv`), with and without version. */
function componentImports(
  host: Record<string, Record<string, AnyFunction>>,
): Record<string, Record<string, AnyFunction>> {
  const imports: Record<string, Record<string, AnyFunction>> = {};
  for (const fn of pluginRuntime.COMPONENT_IMPORTS) {
    const target = host[memberKey(fn)];
    const implementation =
      target?.[fn.func]?.bind(target) ??
      (() => {
        throw new PluginCallError({ code: "unsupported", message: `'${fn.method}' is not available here` });
      });
    const forComponent = imports[interfaceKey(fn)] ?? {};
    forComponent[fn.func] = importFunction(fn, implementation);
    imports[interfaceKey(fn)] = forComponent;
    imports[`${interfaceKey(fn)}@${VERSION}`] = forComponent;
  }
  return imports;
}

function importFunction(fn: ComponentFunction, implementation: AnyFunction): AnyFunction {
  const result = fn.result;
  const wireArgs = (args: unknown[]) => fn.params.map((type, at) => fromComponent(type, args[at], "field"));
  if (result === null) {
    return (...args) => {
      try {
        implementation(...wireArgs(args));
      } catch {
        // A one-way call has no answer to fail.
      }
    };
  }
  return async (...args) => {
    try {
      const value = await implementation(...wireArgs(args));
      return result.ok === null ? undefined : toComponent(result.ok, value);
    } catch (error) {
      // jco lowers the `payload` of what an import throws as the `err` case of its result.
      const failure = pluginErrorOf(error);
      throw Object.assign(new Error(failure.message), { payload: toComponent(PLUGIN_ERROR, failure) });
    }
  };
}

/** The component's exports in the form `PluginProcess` serves. */
function guestExports(
  instance: Instance,
  options: WasmPluginOptions,
): Record<string, Record<string, AnyFunction>> {
  const guest: Record<string, Record<string, AnyFunction>> = {};
  for (const fn of pluginRuntime.COMPONENT_EXPORTS) {
    const exported = instance[`${PACKAGE}/${fn.interface}@${VERSION}`];
    const implementation = exported?.[fn.func];
    if (exported === undefined || implementation === undefined) continue;
    const member = guest[memberKey(fn)] ?? {};
    member[fn.func] = exportFunction(fn, implementation.bind(exported), options);
    guest[memberKey(fn)] = member;
  }
  return guest;
}

function exportFunction(
  fn: ComponentFunction,
  implementation: AnyFunction,
  options: WasmPluginOptions,
): AnyFunction {
  return async (...wireArgs) => {
    let args: unknown[];
    try {
      args = fn.params.map((type, at) => toComponent(type, wireArgs[at]));
    } catch (error) {
      throw new PluginCallError({ code: "invalidInput", message: messageOf(error) });
    }
    let value: unknown;
    try {
      value = await implementation(...args);
    } catch (error) {
      throw exportFailure(error, options);
    }
    if (fn.result === null) return undefined;
    if (fn.result.ok === null) return null;
    try {
      return fromComponent(fn.result.ok, value, "value");
    } catch (error) {
      if (error instanceof ComponentValueError) {
        throw new PluginCallError({ code: "pluginError", message: error.message });
      }
      throw error;
    }
  };
}

/** What an export threw: the `err` of its result, or a trap that ends the instance. */
function exportFailure(error: unknown, options: WasmPluginOptions): unknown {
  if (error instanceof webAssembly.RuntimeError) {
    options.onTrap(error);
    return new PluginCallError({ code: "pluginError", message: `The plugin trapped: ${error.message}` });
  }
  if (typeof error === "object" && error !== null && "payload" in error) {
    const payload = fromComponent(PLUGIN_ERROR, error.payload, "value");
    return new PluginCallError(payload as pluginRuntime.PluginError);
  }
  return error;
}
