import type { PluginModule, pluginRuntime } from "@fdash-app/contracts";
import type { CallContext, CallKv, TaskFiles } from "./call-context.ts";
import { filesOf, type OperationHandler, operationsExport } from "./operation-support.ts";
import { pluginError } from "./plugin-error.ts";
import { type RenditionHandler, renditionsExport } from "./rendition-support.ts";
import type { ScreenDefinition } from "./screen/screen.ts";
import { screensExport } from "./screen-support.ts";
import { httpOf, type TaskHttp } from "./task-http.ts";
import { PLUGIN_API_VERSION } from "./version.ts";
import { type VfsProviderDefinition, vfsExport } from "./vfs-support.ts";

type JsonValue = pluginRuntime.JsonValue;
type VfsPath = pluginRuntime.VfsPath;

export type { CallContext, CallKv, TaskFiles };

/** What a task handler gets besides its input (brief 8.5 `t`). */
export interface TaskContext extends CallContext {
  readonly files: TaskFiles;
  /** HTTP to the manifest's `permissions.network` hosts (capability `http.fetch`). */
  readonly http: TaskHttp;
  /** Reports progress; the core throttles it. */
  progress(update: pluginRuntime.ProgressUpdate): void;
  /** Asks the user; the job waits until it is answered. Rejects with code `cancelled` on cancel. */
  ask(question: pluginRuntime.Question): Promise<pluginRuntime.Answer>;
}

export type CommandHandler = (
  request: pluginRuntime.CommandRequest,
  ctx: CallContext,
) => pluginRuntime.Action | Promise<pluginRuntime.Action>;

/**
 * Values of a column for entries of the details list (plugin API 0.5, capability `columns`): one JSON
 * value per entry, in order, `null` for none; a number for `number` and `date` (epoch ms) columns,
 * a string for `text` and `badge`. fdash asks only for the rows it shows and caches the values by
 * path, size and modification time, so keep it quick: it runs within the call budget.
 */
export type ColumnHandler = (
  entries: readonly pluginRuntime.ColumnEntry[],
  ctx: CallContext,
) => readonly JsonValue[] | Promise<readonly JsonValue[]>;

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
  /** VFS providers by their manifest id (without the plugin id): files opened as folders. */
  readonly vfsProviders?: Readonly<Record<string, VfsProviderDefinition>>;
  /** Operations by their manifest id: `pluginOperation` steps of plans, run in a job's sandbox. */
  readonly operations?: Readonly<Record<string, OperationHandler>>;
  /** Column handlers by full column id (`<plugin>.<name>`, manifest `contributes.columns`). */
  readonly columns?: Readonly<Record<string, ColumnHandler>>;
  /** Rendition handlers by their manifest id (`contributes.renditions`, capability `renditions`). */
  readonly renditions?: Readonly<Record<string, RenditionHandler>>;
  /**
   * Screens that fdash draws (plugin API 0.6.1, capability `screens`), by their full id
   * in the manifest (`contributes.screens`).
   */
  readonly screens?: Readonly<Record<string, ScreenDefinition>>;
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
  /**
   * Shows a form (plugin API 0.5, capability `forms`): fdash draws it from `schema` (the form schema
   * subset), checks the answer against it and then runs this plugin's `submitCommand` where the
   * form was opened, with the answer in `request.formValues` and `context` in `request.formContext`.
   */
  openForm: (form: pluginRuntime.FormRequest): pluginRuntime.Action => ({ tag: "openForm", val: form }),
  /**
   * A job that waits on the jobs bar until the user starts it (plugin API 0.2, ADR-0027): Start runs the
   * template as a plan into the folder shown then, outputs below it. The plugin's manifest must
   * require or use the capability `jobs.drafts`.
   */
  createDraft: (template: pluginRuntime.PlanTemplate): pluginRuntime.Action => ({
    tag: "createDraft",
    val: template,
  }),
} as const;

/**
 * Turns a {@link PluginDefinition} into the default export of a plugin's server entry (brief 8.2):
 * the plugin process calls `create` with the host imports and serves the returned guest exports
 * (`PluginGuestExports`, generated from the WIT, ADR-0023).
 */
export function definePlugin(definition: PluginDefinition): PluginModule {
  return {
    create(host, runtime) {
      let offered: ReadonlySet<string> = new Set();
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
        offered: (capability) => offered.has(capability),
      });
      const exports: pluginRuntime.PluginGuestExports = {
        lifecycle: {
          hello: (hello) => {
            offered = new Set(hello.capabilities);
            return {
              apiVersion: PLUGIN_API_VERSION,
              requires: [...(definition.requires ?? [])],
              uses: [...(definition.uses ?? [])],
            };
          },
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
              files: filesOf(host, call.id),
              http: httpOf(host, call.id),
              progress: (update) => host.job.progress(call.id, update),
              ask: (question) => host.job.ask(call.id, question),
            });
          },
        },
        ...(definition.columns === undefined
          ? {}
          : {
              columns: {
                compute: async (call, columnId, entries) => {
                  const handler = own(definition.columns, columnId);
                  if (handler === undefined) throw pluginError("unsupported", `Unknown column '${columnId}'`);
                  return [...(await handler(entries, context(call)))];
                },
              },
            }),
        ...(definition.renditions === undefined
          ? {}
          : { renditions: renditionsExport(host, definition.renditions, context) }),
        ...(definition.screens === undefined
          ? {}
          : { screens: screensExport(host, definition.screens, context) }),
        ...(definition.vfsProviders === undefined
          ? {}
          : { vfs: vfsExport(host, definition.vfsProviders, context) }),
        ...(definition.operations === undefined
          ? {}
          : {
              operations: operationsExport(host, definition.operations, context, (call) =>
                filesOf(host, call),
              ),
            }),
      };
      return exports;
    },
  };
}

function own<T>(record: Readonly<Record<string, T>> | undefined, key: string): T | undefined {
  return record !== undefined && Object.hasOwn(record, key) ? record[key] : undefined;
}
