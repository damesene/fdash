import {
  fromRuntimePath,
  type PluginHostProcess,
  RuntimeFailure,
  streamBytes,
  toRuntimeError,
} from "@fdash/adapters-node";
import { type ByteSource, ByteSourceError } from "@fdash/application";
import type { pluginRuntime } from "@fdash/contracts";
import { type DomainError, domainError, type Result, type VfsPath } from "@fdash/domain";
import type { OperationIo, OutputSink } from "../executor/types.ts";
import type { TaskFiles } from "../plugin-task/task-files.ts";

/** Serves one host import of a running guest call; `undefined` for imports it does not serve. */
export type Handler = (
  method: string,
  params: Readonly<Record<string, unknown>>,
) => Promise<unknown> | undefined;

/**
 * The host imports of one running operation: `files` over its inputs, `outputs.mkdir` and
 * `outputs.begin` through the executor (whose sink then consumes the plugin's stream), and
 * `job.progress` for its totals. Other imports answer `unsupported`.
 */
export function operationImports(
  host: PluginHostProcess,
  files: TaskFiles,
  io: OperationIo,
  writes: Promise<Result<void, DomainError>>[],
): Handler {
  const path = (value: unknown): VfsPath => {
    const parsed = fromRuntimePath(value as pluginRuntime.VfsPath);
    if (!parsed.ok) throw new RuntimeFailure(toRuntimeError(parsed.error));
    return parsed.value;
  };
  return (method, params) => {
    switch (method) {
      case "files.stat":
        return files.stat(params.path as pluginRuntime.VfsPath);
      case "files.listDir":
        return files.listDir(params.path as pluginRuntime.VfsPath, params.cursor as string | undefined);
      case "files.read":
        return files.read(
          params.path as pluginRuntime.VfsPath,
          params.offset as number | undefined,
          params.length as number | undefined,
        );
      case "outputs.mkdir":
        return (async () => {
          const made = await io.mkdir(path(params.path));
          if (!made.ok) throw new RuntimeFailure(toRuntimeError(made.error));
          return undefined;
        })();
      case "outputs.begin":
        return (async (): Promise<pluginRuntime.OutputDecision> => {
          const sink = await io.begin(path(params.path), params.mtimeMs as number | undefined);
          if (!sink.ok) throw new RuntimeFailure(toRuntimeError(sink.error));
          if (sink.value === undefined) return "skip";
          writes.push(consume(host, Number(params.stream), sink.value));
          return "write";
        })();
      case "job.progress": {
        const update = params.update as pluginRuntime.ProgressUpdate;
        io.progress({
          ...(update.bytesTotal === undefined ? {} : { bytesTotal: update.bytesTotal }),
          ...(update.itemsTotal === undefined ? {} : { itemsTotal: update.itemsTotal }),
        });
        return Promise.resolve(undefined);
      }
      default:
        return undefined;
    }
  };
}

/** Feeds the plugin's output stream into the executor's sink; a lost stream fails the file. */
async function consume(
  host: PluginHostProcess,
  id: number,
  sink: OutputSink,
): Promise<Result<void, DomainError>> {
  const stream = await host.takeStream(id);
  return sink(stream === undefined ? lost(host.pluginId) : streamBytes(stream, host.pluginId));
}

async function* lost(pluginId: string): ByteSource {
  yield* [];
  throw new ByteSourceError(
    domainError("PLUGIN_ERROR", "The plugin's output stream did not arrive", {
      pluginId,
      reason: "protocolError",
    }),
  );
}
