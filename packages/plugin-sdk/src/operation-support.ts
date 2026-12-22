import type { PluginModule, pluginRuntime } from "@fdash-app/contracts";
import type { CallContext, TaskFiles } from "./call-context.ts";
import { pluginError } from "./plugin-error.ts";
import { pumpOut, readIn } from "./streams.ts";

type Host = Parameters<PluginModule["create"]>[0];
type VfsPath = pluginRuntime.VfsPath;

/**
 * Where an operation writes: only its declared outputs (a file, or items below a directory). Each
 * file goes through a stream fdash writes into a partial file and renames into place when the
 * stream ends; conflicts are decided by fdash with the plan's policy before any byte is written.
 */
export interface OperationOutputs {
  /** Creates a folder below a directory output (its parents first). */
  mkdir(path: VfsPath): Promise<void>;
  /**
   * Writes one output file. `skipped` when the plan's conflict policy keeps the existing file; the
   * data is then not read.
   */
  write(path: VfsPath, data: AsyncIterable<Uint8Array>, mtimeMs?: number): Promise<"written" | "skipped">;
}

/** What an operation handler gets (brief 8.6 operations): its request, inputs, outputs, progress. */
export interface OperationContext extends CallContext {
  readonly request: pluginRuntime.OperationRequest;
  /** Read-only access to the inputs and the items below them. */
  readonly files: TaskFiles;
  readonly outputs: OperationOutputs;
  progress(update: pluginRuntime.ProgressUpdate): void;
}

export type OperationHandler = (
  input: pluginRuntime.JsonValue,
  ctx: OperationContext,
) => void | Promise<void>;

/** The guest `operations` export over the plugin's handlers. */
export function operationsExport(
  host: Host,
  handlers: Readonly<Record<string, OperationHandler>>,
  context: (call: pluginRuntime.CallInfo) => CallContext,
  files: (call: number) => TaskFiles,
): pluginRuntime.GuestOperations {
  return {
    run: async (call, request) => {
      const handler = Object.hasOwn(handlers, request.operationId)
        ? handlers[request.operationId]
        : undefined;
      if (handler === undefined)
        throw pluginError("unsupported", `Unknown operation '${request.operationId}'`);
      await handler(request.input, {
        ...context(call),
        request,
        files: files(call.id),
        outputs: outputs(host, call.id),
        progress: (update) => host.job.progress(call.id, update),
      });
    },
  };
}

function outputs(host: Host, call: number): OperationOutputs {
  return {
    mkdir: (path) => host.outputs.mkdir(call, path),
    async write(path, data, mtimeMs) {
      const stream = await host.bytes.open(call);
      let decision: pluginRuntime.OutputDecision;
      try {
        decision = await host.outputs.begin(call, path, stream, mtimeMs);
      } catch (error) {
        host.bytes.abort(stream);
        throw error;
      }
      if (decision === "skip") {
        host.bytes.abort(stream);
        return "skipped";
      }
      await pumpOut(host, stream, data);
      return "written";
    },
  };
}

/** Read-only files over the `files` import (tasks: what `fs` allows; operations: their inputs). */
export function filesOf(host: Host, call: number): TaskFiles {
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
      yield* readIn(host, await host.files.read(call, path, range.offset, range.length));
    },
  };
}
