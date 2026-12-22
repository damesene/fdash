import type { PluginGuestExports, PluginHostImports } from "../generated/plugin-runtime-interfaces.ts";
import type { CallId } from "../generated/plugin-runtime-types.ts";

/**
 * What the server entry of a JavaScript plugin exports by default (brief 8.2): `definePlugin` of
 * `@fdash-app/plugin-sdk/server` builds it. The plugin process imports the entry, calls `create` once
 * with the host imports and the runtime services, and then serves the returned guest exports over
 * the plugin runtime interface (ADR-0023). Plain types, no Node: a plugin written without the SDK
 * implements the same shape.
 */
export interface PluginModule {
  create(host: PluginHostImports, runtime: PluginRuntimeServices): PluginGuestExports;
}

/** What the plugin runtime offers besides the WIT imports. */
export interface PluginRuntimeServices {
  /** Aborted when the host no longer needs the answer to the call (`$/cancel`, a cancelled job). */
  signal(call: CallId): PluginAbortSignal;
}

/** Cancellation as plugins see it, without DOM or Node types. */
export interface PluginAbortSignal {
  readonly aborted: boolean;
  /** Runs `listener` once when the call is aborted; at once when it already is. */
  onAbort(listener: () => void): void;
}
