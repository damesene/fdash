import type { PluginAbortSignal, PluginModule, pluginRuntime } from "@fdash/contracts";
import { PLUGIN_API_VERSION } from "./version.ts";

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

/** What a task handler gets besides its input (brief 8.5 `t`). */
export interface TaskContext extends CallContext {
  readonly files: TaskFiles;
  /** Reports progress; the core throttles it. */
  progress(update: pluginRuntime.ProgressUpdate): void;
  /** Asks the user; the job waits until it is answered. Rejects with code `cancelled` on cancel. */
  ask(question: pluginRuntime.Question): Promise<pluginRuntime.Answer>;
}

export type CommandHandler = (
  request: pluginRuntime.CommandRequest,
  ctx: CallContext,
) => pluginRuntime.Action | Promise<pluginRuntime.Action>;

export type TaskHandler = (
  input: JsonValue,
  t: TaskContext,
) => pluginRuntime.TaskResult | Promise<pluginRuntime.TaskResult>;

/** A plugin's server code, as authors write it (brief 8.5). */
export interface PluginDefinition {
  /** Host capabilities the plugin cannot work without (ADR-0020); checked at the handshake. */
  readonly requires?: readonly string[];
  /** Capabilities it uses when the host offers them. */
  readonly uses?: readonly string[];
  /** Runs once in the plugin host before its first call. */
  activate?(activation: pluginRuntime.Activation): void | Promise<void>;
  deactivate?(): void | Promise<void>;
  /** Command handlers by full command id (`<plugin>.<name>`); they return an action quickly. */
  readonly commands?: Readonly<Record<string, CommandHandler>>;
  /** Long work by task id, run as a job in a sandbox process; returns a plan and/or a report. */
  readonly tasks?: Readonly<Record<string, TaskHandler>>;
}

/** Builds the actions a command returns (brief 8.5). */
export const actions = {
  none: (): pluginRuntime.Action => ({ tag: "none" }),
  message: (level: pluginRuntime.MessageLevel, text: string): pluginRuntime.Action => ({
    tag: "showMessage",
    val: { level, text },
  }),
  startTask: (taskId: string, input: JsonValue, label?: string): pluginRuntime.Action => ({
    tag: "startTask",
    val: label === undefined ? { taskId, input } : { taskId, input, label },
  }),
  submitPlan: (plan: pluginRuntime.Plan): pluginRuntime.Action => ({ tag: "submitPlan", val: plan }),
  openPath: (path: VfsPath): pluginRuntime.Action => ({ tag: "openPath", val: path }),
} as const;

/** An error a handler throws for an expected failure; the core shows its message. */
export function pluginError(
  code: pluginRuntime.ErrorCode,
  message: string,
): Error & pluginRuntime.PluginError {
  return Object.assign(new Error(message), { code });
}

/** Chunks read from the host per `bytes.read` call. */
const READ_CHUNK = 1 << 20;

/**
 * Turns a {@link PluginDefinition} into the default export of a plugin's server entry (brief 8.2):
 * the plugin process calls `create` with the host imports and serves the returned guest exports
 * (`PluginGuestExports`, generated from the WIT, ADR-0023).
 */
export function definePlugin(definition: PluginDefinition): PluginModule {
  return {
    create(host, runtime) {
      const context = (call: pluginRuntime.CallInfo): CallContext => ({
        call,
        signal: runtime.signal(call.id),
        log: host.log,
        kv: {
          get: (scope, key) => host.kv.get(call.id, scope, key),
          set: (scope, key, value) => host.kv.set(call.id, scope, key, value),
          delete: (scope, key) => host.kv.delete(call.id, scope, key),
          list: (scope, prefix) => host.kv.list(call.id, scope, prefix),
        },
        settings: () => host.settings.get(call.id),
      });
      const exports: pluginRuntime.PluginGuestExports = {
        lifecycle: {
          hello: () => ({
            sdkVersion: PLUGIN_API_VERSION,
            requires: [...(definition.requires ?? [])],
            uses: [...(definition.uses ?? [])],
          }),
          activate: (activation) => definition.activate?.(activation),
          deactivate: () => definition.deactivate?.(),
        },
        commands: {
          invoke: (call, request) => {
            const handler = own(definition.commands, request.commandId);
            if (handler === undefined)
              throw pluginError("unsupported", `Unknown command '${request.commandId}'`);
            return handler(request, context(call));
          },
        },
        tasks: {
          run: (call, request) => {
            const handler = own(definition.tasks, request.taskId);
            if (handler === undefined) throw pluginError("unsupported", `Unknown task '${request.taskId}'`);
            const base = context(call);
            return handler(request.input, {
              ...base,
              files: taskFiles(host, call.id),
              progress: (update) => host.job.progress(call.id, update),
              ask: (question) => host.job.ask(call.id, question),
            });
          },
        },
      };
      return exports;
    },
  };
}

function own<T>(record: Readonly<Record<string, T>> | undefined, key: string): T | undefined {
  return record !== undefined && Object.hasOwn(record, key) ? record[key] : undefined;
}

function taskFiles(host: Parameters<PluginModule["create"]>[0], call: number): TaskFiles {
  return {
    stat: (path) => host.files.stat(call, path),
    async *list(path) {
      let cursor: string | undefined;
      do {
        const page = await host.files.listDir(call, path, cursor);
        yield* page.entries;
        cursor = page.cursor;
      } while (cursor !== undefined);
    },
    async *read(path, range = {}) {
      const stream = await host.files.read(call, path, range.offset, range.length);
      let finished = false;
      try {
        for (;;) {
          const chunk = await host.bytes.read(stream, READ_CHUNK);
          if (chunk.length === 0) break;
          yield chunk;
        }
        finished = true;
      } finally {
        // A consumer that stops early (break, an error) releases the rest of the stream.
        if (!finished) host.bytes.cancel(stream);
      }
    },
  };
}
