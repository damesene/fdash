import type { EntryName } from "./entry-name.ts";
import type { VfsPath } from "./vfs-path.ts";

/** JSON data, as plugin operation input is (validated against the operation's JSON Schema). */
export type JsonValue =
  null | boolean | number | string | readonly JsonValue[] | { readonly [key: string]: JsonValue };

/** One filesystem mutation. Operations are only ever executed by the core job runtime. */
export type Operation =
  | { readonly type: "mkdir"; readonly path: VfsPath }
  /** File or directory (recursive). */
  | { readonly type: "copy"; readonly from: VfsPath; readonly to: VfsPath }
  | { readonly type: "move"; readonly from: VfsPath; readonly to: VfsPath }
  /** Rename inside the same directory. */
  | { readonly type: "rename"; readonly path: VfsPath; readonly newName: EntryName }
  /** Recursive for directories, permanent in v1. */
  | { readonly type: "delete"; readonly path: VfsPath }
  /** Small files only (limit from configuration, default 1 MiB), for example `.nfo` from plugins. */
  | { readonly type: "writeFile"; readonly path: VfsPath; readonly content: Uint8Array }
  /**
   * Work done by plugin code inside the job worker (pack into an archive, unpack one). The plugin
   * reads only `inputs` (and items below them) and writes only `declaredOutputs`: each output is
   * written through a stream the core gives it, into a partial file that the core renames
   * atomically at the end, so outputs get the same checks, conflict handling and cleanup as any
   * other target (brief 8.1, ADR-0003). An output may be a directory (unpacking): it is a write
   * scope, the core creates it when missing, and the plugin creates items below it, each through a
   * core stream with the plan's conflict policy. A root can be such a scope.
   */
  | {
      readonly type: "pluginOperation";
      readonly pluginId: string;
      readonly operationId: string;
      readonly input: JsonValue;
      readonly inputs: readonly VfsPath[];
      readonly declaredOutputs: readonly VfsPath[];
    };

export type OperationType = Operation["type"];

/** The paths an operation creates or replaces (empty for `delete`). */
export function operationTargets(operation: Operation): readonly VfsPath[] {
  switch (operation.type) {
    case "mkdir":
    case "writeFile":
      return [operation.path];
    case "copy":
    case "move":
      return [operation.to];
    case "rename": {
      const target = operation.path.parent()?.child(operation.newName);
      return target === undefined ? [] : [target];
    }
    case "delete":
      return [];
    case "pluginOperation":
      return operation.declaredOutputs;
  }
}

/** Every path an operation modifies (removes, replaces or creates). */
export function operationWrites(operation: Operation): readonly VfsPath[] {
  switch (operation.type) {
    case "mkdir":
    case "writeFile":
    case "delete":
      return [operation.path];
    case "copy":
      return [operation.to];
    case "move":
      return [operation.from, operation.to];
    case "rename":
      return [operation.path, ...operationTargets(operation)];
    case "pluginOperation":
      return operation.declaredOutputs;
  }
}

/** Every existing path an operation reads or acts upon. */
export function operationSources(operation: Operation): readonly VfsPath[] {
  switch (operation.type) {
    case "copy":
    case "move":
      return [operation.from];
    case "rename":
    case "delete":
      return [operation.path];
    case "mkdir":
    case "writeFile":
      return [];
    case "pluginOperation":
      return operation.inputs;
  }
}
