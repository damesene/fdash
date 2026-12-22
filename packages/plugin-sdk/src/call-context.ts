import type { PluginAbortSignal, pluginRuntime } from "@fdash-app/contracts";

type JsonValue = pluginRuntime.JsonValue;
type VfsPath = pluginRuntime.VfsPath;

/** The key-value store of the plugin for one call (ADR-0020): `global` or the caller's `user` scope. */
export interface CallKv {
  get(scope: pluginRuntime.KvScope, key: string): Promise<JsonValue | null>;
  set(scope: pluginRuntime.KvScope, key: string, value: JsonValue): Promise<void>;
  delete(scope: pluginRuntime.KvScope, key: string): Promise<void>;
  list(scope: pluginRuntime.KvScope, prefix?: string): Promise<string[]>;
}

/** What every handler gets: who it acts for, cancellation, logging, storage and settings. */
export interface CallContext {
  readonly call: pluginRuntime.CallInfo;
  /** Aborted when the core no longer needs the answer (a cancelled job, a closed request). */
  readonly signal: PluginAbortSignal;
  readonly log: pluginRuntime.HostLog;
  readonly kv: CallKv;
  /** The plugin's settings (manifest `contributes.settings`). */
  settings(): Promise<JsonValue>;
  /**
   * Whether this process was offered a capability in the handshake: one the plugin `uses` and
   * adapts to, or `wasm.threads`, which fdash grants only to its own built-in plugins (ADR-0034).
   */
  offered(capability: string): boolean;
}

/** Read-only files of a task (brief 8.8): what the manifest's `fs` permission allows. */
export interface TaskFiles {
  stat(path: VfsPath): Promise<pluginRuntime.Entry>;
  /** Every entry of a folder, page by page. */
  list(path: VfsPath): AsyncIterable<pluginRuntime.Entry>;
  /** The file's bytes as chunks, optionally from `offset` and at most `length`. */
  read(
    path: VfsPath,
    range?: { readonly offset?: number; readonly length?: number },
  ): AsyncIterable<Uint8Array>;
}
