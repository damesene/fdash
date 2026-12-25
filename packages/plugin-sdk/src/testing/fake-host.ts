import { networkAllows, type PluginModule, type pluginRuntime } from "@fdash-app/contracts";
import { pluginError } from "../plugin-error.ts";
import { utf8Bytes } from "../utf8.ts";
import type { FakeFiles } from "./fake-files.ts";
import type { FakeStreams } from "./fake-streams.ts";

type Host = Parameters<PluginModule["create"]>[0];
type JsonValue = pluginRuntime.JsonValue;
type VfsPath = pluginRuntime.VfsPath;

/** One message between the harness (playing fdash) and the plugin, in the order they happened. */
export interface HarnessMessage {
  /** `plugin`: fdash called the plugin (`commands.invoke`); `host`: the plugin called fdash (`files.read`). */
  readonly to: "plugin" | "host";
  /** `<interface>.<method>` of the plugin runtime (ADR-0023). Stream calls (`bytes.*`) are not logged. */
  readonly method: string;
  /** The arguments after the call id. */
  readonly params: readonly unknown[];
}

export interface HarnessLogEntry {
  readonly level: pluginRuntime.LogLevel;
  readonly message: string;
  readonly fields: JsonValue | undefined;
}

/** An HTTP request of a task as the harness's `http` handler sees it, its body as text. */
export interface HarnessHttpRequest {
  readonly method: string;
  readonly url: string;
  readonly headers: readonly pluginRuntime.HttpHeader[];
  readonly body: string | undefined;
}

export interface HarnessHttpResponse {
  readonly status: number;
  readonly headers?: readonly pluginRuntime.HttpHeader[];
  readonly body?: string | Uint8Array;
}

/** What the fake host serves; the harness fills it from its options. */
export interface FakeHostSetup {
  readonly files: FakeFiles;
  readonly streams: FakeStreams;
  readonly settings: JsonValue;
  /** `undefined`: no `permissions` to enforce (no manifest given). */
  readonly fs: "none" | "read" | undefined;
  readonly network: readonly string[] | undefined;
  readonly http:
    | ((request: HarnessHttpRequest) => HarnessHttpResponse | Promise<HarnessHttpResponse>)
    | undefined;
  readonly answer:
    | ((question: pluginRuntime.Question) => pluginRuntime.Answer | Promise<pluginRuntime.Answer>)
    | undefined;
  readonly decideOutput: (path: VfsPath) => pluginRuntime.OutputDecision;
}

/** What the fake host records, for assertions. */
export interface FakeHostRecord {
  readonly messages: HarnessMessage[];
  readonly progress: pluginRuntime.ProgressUpdate[];
  readonly logs: HarnessLogEntry[];
  /** Key-value data by `global/<key>` and `user/<userId>/<key>`. */
  readonly kv: Map<string, JsonValue>;
  /** Output files an operation wrote, by path below the root (`out/a.zip`). */
  readonly written: Map<string, Uint8Array>;
  /** Output folders an operation created, by path below the root. */
  readonly folders: string[];
  /** Pending output writes; the harness waits for them before an operation call returns. */
  readonly pendingOutputs: Promise<unknown>[];
  /** The caller of each open call, for the `user` key-value scope. */
  readonly callers: Map<number, pluginRuntime.Caller>;
  /** The source bytes of each open mount. */
  readonly sources: Map<number, Uint8Array>;
}

/** The limits of fdash's store (`MAX_PLUGIN_KEY_UNITS` and `MAX_PLUGIN_VALUE_BYTES` in the Rust core). */
const MAX_KEY_UNITS = 256;
const MAX_VALUE_BYTES = 64 * 1024;

function checkKey(key: string): void {
  if (key.length >= 1 && key.length <= MAX_KEY_UNITS) return;
  throw pluginError("invalidInput", `A key has 1 to ${MAX_KEY_UNITS} UTF-16 code units`);
}

function checkValue(value: JsonValue): void {
  if (utf8Bytes(JSON.stringify(value)).length <= MAX_VALUE_BYTES) return;
  throw pluginError("invalidInput", `A value may have at most ${MAX_VALUE_BYTES} bytes`);
}

/** The host imports a plugin gets (`PluginHostImports`), served in memory and logged. */
export function fakeHost(setup: FakeHostSetup, record: FakeHostRecord): Host {
  const log = (method: string, params: readonly unknown[]) =>
    record.messages.push({ to: "host", method, params });
  const readable = () => {
    if (setup.fs === "none")
      throw pluginError("permissionDenied", "The manifest grants no file access (permissions.fs)");
  };
  const kvKey = (call: number, scope: pluginRuntime.KvScope, key: string) => {
    if (scope === "global") return `global/${key}`;
    const caller = record.callers.get(call);
    if (caller === undefined) throw pluginError("invalidInput", `Call ${call} is not open`);
    return `user/${caller.userId}/${key}`;
  };
  return {
    log: {
      write: (level, message, fields) => {
        log("log.write", [level, message, fields]);
        record.logs.push({ level, message, fields });
      },
    },
    kv: {
      get: async (call, scope, key) => {
        log("kv.get", [scope, key]);
        checkKey(key);
        return record.kv.get(kvKey(call, scope, key)) ?? null;
      },
      set: async (call, scope, key, value) => {
        log("kv.set", [scope, key, value]);
        checkKey(key);
        checkValue(value);
        record.kv.set(kvKey(call, scope, key), value);
      },
      delete: async (call, scope, key) => {
        log("kv.delete", [scope, key]);
        checkKey(key);
        record.kv.delete(kvKey(call, scope, key));
      },
      list: async (call, scope, prefix) => {
        log("kv.list", [scope, prefix]);
        const base = kvKey(call, scope, "");
        return [...record.kv.keys()]
          .filter((key) => key.startsWith(base + (prefix ?? "")))
          .map((key) => key.slice(base.length))
          .sort();
      },
    },
    settings: {
      get: async () => {
        log("settings.get", []);
        return setup.settings;
      },
    },
    source: {
      read: async (_call, mount, offset, length) => {
        log("source.read", [mount, offset, length]);
        const source = record.sources.get(mount);
        if (source === undefined) throw pluginError("notFound", `Mount ${mount} is not open`);
        return setup.streams.incoming(source.slice(offset, offset + length));
      },
    },
    files: {
      stat: async (_call, path) => {
        log("files.stat", [path]);
        readable();
        return setup.files.stat(path);
      },
      listDir: async (_call, path, cursor) => {
        log("files.listDir", [path, cursor]);
        readable();
        return setup.files.list(path, cursor);
      },
      read: async (_call, path, offset, length) => {
        log("files.read", [path, offset, length]);
        readable();
        return setup.streams.incoming(setup.files.read(path, offset, length));
      },
    },
    outputs: {
      mkdir: async (_call, path) => {
        log("outputs.mkdir", [path]);
        record.folders.push(belowRoot(path));
      },
      begin: async (_call, path, stream, mtimeMs) => {
        log("outputs.begin", [path, stream, mtimeMs]);
        const decision = setup.decideOutput(path);
        if (decision === "write") {
          record.pendingOutputs.push(
            setup.streams.collect(stream).then((bytes) => record.written.set(belowRoot(path), bytes)),
          );
        }
        return decision;
      },
    },
    job: {
      progress: (_call, update) => {
        log("job.progress", [update]);
        record.progress.push(update);
      },
      ask: async (_call, question) => {
        log("job.ask", [question]);
        if (setup.answer === undefined)
          throw pluginError("unsupported", "The harness has no `answer` handler");
        return setup.answer(question);
      },
    },
    http: {
      fetch: async (_call, request) => {
        log("http.fetch", [request]);
        if (setup.http === undefined) throw pluginError("unsupported", "The harness has no `http` handler");
        if (setup.network !== undefined && !networkAllows(request.url, setup.network)) {
          throw pluginError("permissionDenied", `'${request.url}' is not in the plugin's network permission`);
        }
        // As in fdash: streamed request bodies are not supported yet.
        if (request.body?.tag === "stream")
          throw pluginError("unsupported", "Streamed request bodies are not supported yet");
        const body = request.body?.val;
        const response = await setup.http({
          method: request.method,
          url: request.url,
          headers: request.headers,
          body,
        });
        const bytes =
          typeof response.body === "string" ? utf8Bytes(response.body) : (response.body ?? new Uint8Array());
        return {
          status: response.status,
          headers: [...(response.headers ?? [])],
          body: setup.streams.incoming(bytes),
        };
      },
    },
    bytes: {
      open: async () => setup.streams.open(),
      read: async (stream, maxBytes) => setup.streams.read(stream, maxBytes),
      cancel: (stream) => setup.streams.cancel(stream),
      write: async (stream, data) => setup.streams.write(stream, data),
      finish: async (stream) => setup.streams.finish(stream),
      abort: (stream) => setup.streams.abort(stream),
    },
  };
}

/** A path's names below its root, `/`-separated (`out/a.zip`). */
function belowRoot(path: VfsPath): string {
  return path.segments.map((segment) => segment.val).join("/");
}
