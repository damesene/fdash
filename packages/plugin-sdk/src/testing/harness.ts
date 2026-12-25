import {
  missingCapabilities,
  PLUGIN_CAPABILITIES,
  type PluginManifest,
  type PluginModule,
  parsePluginManifest,
  type pluginRuntime,
  renamedManifestField,
} from "@fdash-app/contracts";
import { utf8Text } from "../utf8.ts";
import { PLUGIN_API_VERSION } from "../version.ts";
import { apiRangeProblem } from "./api-range.ts";
import { FakeFiles, type FakeFileTree } from "./fake-files.ts";
import {
  type FakeHostRecord,
  fakeHost,
  type HarnessHttpRequest,
  type HarnessHttpResponse,
  type HarnessLogEntry,
  type HarnessMessage,
} from "./fake-host.ts";
import { FakeStreams } from "./fake-streams.ts";
import { type HarnessMount, mountOf } from "./harness-mount.ts";

type JsonValue = pluginRuntime.JsonValue;
type VfsPath = pluginRuntime.VfsPath;

export interface PluginHarnessOptions {
  /**
   * The plugin's `manifest.json` content. When given it is validated as fdash validates it (the
   * harness throws on an invalid one, and on an `api` range that does not begin at the API version of this SDK), and the harness behaves like fdash for it: its id, only
   * declared commands are invoked, `permissions.fs` and `permissions.network` are enforced.
   */
  readonly manifest?: unknown;
  /** Without a manifest: the plugin id (default `test-plugin`). */
  readonly pluginId?: string;
  /** The fake root the files live in (default `test`); see {@link PluginHarness.path}. */
  readonly rootId?: string;
  readonly files?: FakeFileTree;
  /** Modification time of every fake file (default 0). */
  readonly mtimeMs?: number;
  /** The root is read-only in fdash: `files.stat` says `writable: false` of its folders. */
  readonly readOnlyRoot?: boolean;
  /** What `settings.get` answers (default `{}`). */
  readonly settings?: JsonValue;
  /** Answers a task's `http.fetch`; without it every request fails with `unsupported`. */
  readonly http?: (request: HarnessHttpRequest) => HarnessHttpResponse | Promise<HarnessHttpResponse>;
  /** Answers a task's `job.ask`; without it every question fails with `unsupported`. */
  readonly answer?: (
    question: pluginRuntime.Question,
  ) => pluginRuntime.Answer | Promise<pluginRuntime.Answer>;
  /** Whether an operation output is written (default `write`; `skip` as the plan's conflict policy would). */
  readonly decideOutput?: (path: VfsPath) => pluginRuntime.OutputDecision;
  /** Who calls (default the owner, as in fdash v1). */
  readonly caller?: pluginRuntime.Caller;
  /** Capabilities offered at the handshake (default: all this SDK knows). */
  readonly capabilities?: readonly string[];
  /** Largest chunk of a stream toward the plugin (default 64 KiB), so plugins see several chunks. */
  readonly chunkSize?: number;
}

/** What a command call carries besides its id; the harness fills in the rest. */
export type HarnessCommandRequest = Partial<Omit<pluginRuntime.CommandRequest, "commandId">>;

export interface HarnessOperationRequest {
  readonly input?: JsonValue;
  readonly inputs: readonly VfsPath[];
  readonly outputs: readonly VfsPath[];
  readonly outputKind?: pluginRuntime.OutputKind;
}

export interface HarnessRenditionRequest {
  readonly sourceName?: string;
  /** 256 by default. */
  readonly maxEdge?: number;
  /** `["webp", "jpeg", "png"]` by default. */
  readonly formats?: readonly pluginRuntime.RasterFormat[];
}

export type HarnessRendition = Omit<pluginRuntime.Rendition, "bytes"> & { readonly bytes: Uint8Array };

/**
 * A plugin's server module run in memory with the harness playing fdash (a fake host with fake
 * files, key-value store, settings, HTTP and streams). It calls the plugin as fdash does, over the
 * plugin runtime interface, and records every message, so plugin authors test their plugin
 * without fdash, processes or a disk.
 */
export interface PluginHarness {
  readonly pluginId: string;
  /** The manifest as fdash reads it (defaults applied), when one was given. */
  readonly manifest: PluginManifest | undefined;
  /** A path in the fake root: `path("notes/a.txt")`; `path("")` is the root. */
  path(text: string): VfsPath;
  /** The handshake (`lifecycle.hello`); rejects as fdash stops the plugin when a required capability is missing. */
  hello(context?: pluginRuntime.RunContext): Promise<pluginRuntime.HelloReply>;
  activate(event?: string): Promise<void>;
  deactivate(): Promise<void>;
  command(commandId: string, request?: HarnessCommandRequest): Promise<pluginRuntime.Action>;
  task(taskId: string, input: JsonValue): Promise<pluginRuntime.TaskResult>;
  columns(columnId: string, entries: readonly pluginRuntime.ColumnEntry[]): Promise<JsonValue[]>;
  validateSettings(settings: JsonValue): Promise<pluginRuntime.SettingProblem[]>;
  /** Opens `source` with a VFS provider (its manifest id) as fdash mounts an archive. */
  mount(providerId: string, source: Uint8Array, sourceName?: string): Promise<HarnessMount>;
  /**
   * Makes a rendition of `source` (a manifest `contributes.renditions` id), as fdash asks for a
   * thumbnail: the image's bytes collected from the stream the plugin writes.
   */
  render(
    renditionId: string,
    source: Uint8Array,
    request?: HarnessRenditionRequest,
  ): Promise<HarnessRendition>;
  /** Runs an operation; its output files are in {@link written} when it resolves. */
  operation(operationId: string, request: HarnessOperationRequest): Promise<void>;
  /** Aborts every call in progress (as a cancelled job does). */
  cancel(): void;
  readonly messages: readonly HarnessMessage[];
  readonly progress: readonly pluginRuntime.ProgressUpdate[];
  readonly logs: readonly HarnessLogEntry[];
  /** Key-value data by `global/<key>` and `user/<userId>/<key>`. */
  readonly kv: ReadonlyMap<string, JsonValue>;
  /** Output files written by operations, by path below the root. */
  readonly written: ReadonlyMap<string, Uint8Array>;
  /** {@link written} as text (UTF-8). */
  writtenText(path: string): string | undefined;
  /** Output folders created by operations, by path below the root. */
  readonly folders: readonly string[];
}

const OWNER: pluginRuntime.Caller = { userId: "owner", displayName: "Owner" };

/** Starts a harness for the default export of a plugin's server entry (`definePlugin(...)`). */
export function createPluginHarness(plugin: PluginModule, options: PluginHarnessOptions = {}): PluginHarness {
  const manifest = options.manifest === undefined ? undefined : parsed(options.manifest);
  const pluginId = manifest?.id ?? options.pluginId ?? "test-plugin";
  const files = new FakeFiles(
    options.rootId ?? "test",
    options.files ?? {},
    options.mtimeMs ?? 0,
    options.readOnlyRoot !== true,
  );
  const streams = new FakeStreams(options.chunkSize ?? 64 * 1024);
  const record: FakeHostRecord = {
    messages: [],
    progress: [],
    logs: [],
    kv: new Map(),
    written: new Map(),
    folders: [],
    pendingOutputs: [],
    callers: new Map(),
    sources: new Map(),
  };
  const host = fakeHost(
    {
      files,
      streams,
      settings: options.settings ?? {},
      fs: manifest?.permissions.fs,
      network: manifest?.permissions.network,
      http: options.http,
      answer: options.answer,
      decideOutput: options.decideOutput ?? (() => "write"),
    },
    record,
  );
  const aborts = new Map<number, Set<() => void>>();
  const aborted = new Set<number>();
  const guest = plugin.create(host, {
    signal: (call) => ({
      get aborted() {
        return aborted.has(call);
      },
      onAbort(listener) {
        if (aborted.has(call)) listener();
        else aborts.set(call, (aborts.get(call) ?? new Set()).add(listener));
      },
    }),
  });
  let nextCall = 1;
  /** Calls the plugin as fdash does: logged, with a fresh call id and the caller. */
  async function invoke<T>(
    method: string,
    params: readonly unknown[],
    run: (call: pluginRuntime.CallInfo) => T | Promise<T>,
  ): Promise<T> {
    record.messages.push({ to: "plugin", method, params });
    const call = { id: nextCall, caller: options.caller ?? OWNER };
    nextCall += 1;
    record.callers.set(call.id, call.caller);
    try {
      return await run(call);
    } finally {
      record.callers.delete(call.id);
      aborts.delete(call.id);
    }
  }
  const exported = <K extends keyof pluginRuntime.PluginGuestExports>(name: K) => {
    const part = guest[name];
    if (part === undefined) throw new Error(`The plugin exports no '${name}' (its definePlugin has none)`);
    return part as NonNullable<pluginRuntime.PluginGuestExports[K]>;
  };
  return {
    pluginId,
    manifest,
    path: (text) => files.path(text),
    async hello(context = "host") {
      const offered = [...(options.capabilities ?? PLUGIN_CAPABILITIES)];
      const reply = await invoke("lifecycle.hello", [context], () =>
        guest.lifecycle.hello({
          hostVersion: "harness",
          apiVersions: [PLUGIN_API_VERSION],
          capabilities: offered,
          context,
          pluginId,
        }),
      );
      const missing = missingCapabilities({ capabilities: offered }, reply);
      if (missing.length > 0)
        throw new Error(`The plugin requires capabilities fdash does not offer: ${missing.join(", ")}`);
      return reply;
    },
    activate: (event = "onStartup") =>
      invoke("lifecycle.activate", [event], () => guest.lifecycle.activate({ event })),
    deactivate: () => invoke("lifecycle.deactivate", [], () => guest.lifecycle.deactivate()),
    command(commandId, request = {}) {
      if (
        manifest !== undefined &&
        !manifest.contributes.commands.some((command) => command.id === commandId)
      ) {
        throw new Error(`'${commandId}' is not a command of the manifest; fdash would not call it`);
      }
      const full = { selection: [], layout: "dual", pointer: "fine", ...request, commandId };
      return invoke("commands.invoke", [full], (call) => exported("commands").invoke(call, full));
    },
    task: (taskId, input) =>
      invoke("tasks.run", [taskId, input], (call) => exported("tasks").run(call, { taskId, input })),
    columns: (columnId, entries) =>
      invoke("columns.compute", [columnId, entries], (call) =>
        exported("columns").compute(call, columnId, [...entries]),
      ),
    validateSettings: (settings) =>
      invoke("settingsValidation.validate", [settings], (call) =>
        exported("settingsValidation").validate(call, settings),
      ),
    mount: (providerId, source, sourceName = "source") =>
      mountOf({ providerId, source, sourceName, record, streams, invoke, vfs: () => exported("vfs") }),
    async render(renditionId, source, request = {}) {
      const sourceId = 0x8000_0000 + record.sources.size;
      record.sources.set(sourceId, source);
      const full = {
        renditionId,
        source: sourceId,
        sourceName: { tag: "text" as const, val: request.sourceName ?? "source" },
        sourceSize: source.length,
        maxEdge: request.maxEdge ?? 256,
        formats: [...(request.formats ?? ["webp", "jpeg", "png"])],
      };
      try {
        const made = await invoke("renditions.render", [full], (call) =>
          exported("renditions").render(call, full),
        );
        return { ...made, bytes: await streams.collect(made.bytes) };
      } finally {
        record.sources.delete(sourceId);
      }
    },
    async operation(operationId, request) {
      const full = {
        operationId,
        input: request.input ?? {},
        inputs: [...request.inputs],
        outputs: [...request.outputs],
        outputKind: request.outputKind ?? "file",
      };
      await invoke("operations.run", [full], (call) => exported("operations").run(call, full));
      await Promise.all(record.pendingOutputs.splice(0));
    },
    cancel() {
      for (const call of record.callers.keys()) {
        aborted.add(call);
        for (const listener of aborts.get(call) ?? []) listener();
        aborts.delete(call);
      }
    },
    messages: record.messages,
    progress: record.progress,
    logs: record.logs,
    kv: record.kv,
    written: record.written,
    writtenText: (path) => {
      const bytes = record.written.get(path);
      return bytes === undefined ? undefined : utf8Text(bytes);
    },
    folders: record.folders,
  };
}

function parsed(raw: unknown): PluginManifest {
  const renamed = renamedManifestField(raw);
  if (renamed !== undefined) throw new Error(`The manifest is not valid:\n${renamed}`);
  const result = parsePluginManifest(raw);
  if (result.success) {
    const problem = apiRangeProblem(result.data.api);
    if (problem !== undefined) throw new Error(`The manifest does not fit this SDK:\n${problem}`);
    return result.data;
  }
  const problems = result.error.issues.map(
    (issue) => `${issue.path.join(".") || "(manifest)"}: ${issue.message}`,
  );
  throw new Error(`The manifest is not valid:\n${problems.join("\n")}`);
}
