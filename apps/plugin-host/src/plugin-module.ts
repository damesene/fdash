// Replaced by the generated runtime interface (M5 WIT).

/**
 * What a plugin's server entry exports by default, as the layer-1 host runs it: the handshake data
 * (ADR-0020), optional `activate` and `deactivate`, and methods callable by name. Layer 2 generates
 * the real runtime interface from WIT and `definePlugin` from the SDK; this seam keeps the host
 * lifecycle testable until then.
 */
export interface PluginModule {
  /** SDK version the plugin was built against. */
  readonly sdkVersion: string;
  readonly requires: readonly string[];
  readonly uses: readonly string[];
  activate(): Promise<void>;
  deactivate(): Promise<void>;
  /** Runs a method; `undefined` when the plugin has none of that name. */
  method(name: string): ((args: unknown) => Promise<unknown>) | undefined;
}

/** Checks the default export of a plugin module; a message names what is wrong. */
export function toPluginModule(exported: unknown): PluginModule | string {
  if (typeof exported !== "object" || exported === null)
    return "The server entry has no default export object";
  const record = exported as Record<string, unknown>;
  if (typeof record.sdkVersion !== "string") return "The default export has no sdkVersion";
  const names = (key: string): readonly string[] | undefined => {
    const value = record[key] ?? [];
    return Array.isArray(value) && value.every((item) => typeof item === "string") ? value : undefined;
  };
  const requires = names("requires");
  const uses = names("uses");
  if (requires === undefined || uses === undefined)
    return "requires and uses must be lists of capability names";
  const methods = (record.methods ?? {}) as Record<string, unknown>;
  const call = async (key: string) => {
    const fn = record[key];
    if (typeof fn === "function") await (fn as () => unknown).call(exported);
  };
  return {
    sdkVersion: record.sdkVersion,
    requires,
    uses,
    activate: () => call("activate"),
    deactivate: () => call("deactivate"),
    method: (name) => {
      const fn = Object.hasOwn(methods, name) ? methods[name] : undefined;
      return typeof fn === "function"
        ? async (args) => (fn as (args: unknown) => unknown).call(methods, args)
        : undefined;
    },
  };
}
