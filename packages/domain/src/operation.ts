import type { EntryName } from "./entry-name.ts";
import type { VfsPath } from "./vfs-path.ts";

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
  | { readonly type: "writeFile"; readonly path: VfsPath; readonly content: Uint8Array };

export type OperationType = Operation["type"];

/** The path an operation creates or replaces, if any. */
export function operationTarget(operation: Operation): VfsPath | undefined {
  switch (operation.type) {
    case "mkdir":
    case "writeFile":
      return operation.path;
    case "copy":
    case "move":
      return operation.to;
    case "rename": {
      const parent = operation.path.parent();
      return parent?.child(operation.newName);
    }
    case "delete":
      return undefined;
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
    case "rename": {
      const target = operationTarget(operation);
      return target === undefined ? [operation.path] : [operation.path, target];
    }
  }
}
