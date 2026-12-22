// Generated from packages/contracts/wit by tooling/wit-codegen (ADR-0023). Do not edit:
// change the WIT and run `pnpm gen:plugin-runtime`.

/**
 * A value's type inside a WebAssembly component under jco (ADR-0037): `int` is a JavaScript number
 * (up to 32 bits), `bigint` a 64-bit integer, `bytes` a `Uint8Array` (`list<u8>`), `json` JSON
 * text, `ref` a record, enum or variant of `COMPONENT_TYPES`. Aliases are resolved.
 */
export type ComponentType =
  | "bool"
  | "string"
  | "f64"
  | "int"
  | "bigint"
  | "bytes"
  | "json"
  | { readonly list: ComponentType }
  | { readonly option: ComponentType }
  | { readonly ref: string };

/** A record field, camelCase in both forms; an `option` field may be absent in JSON. */
export type ComponentField = readonly [name: string, type: ComponentType];

/** A variant case: its JSON tag, the kebab-case tag jco uses, its payload. */
export type ComponentCase = readonly [tag: string, wit: string, type: ComponentType | null];

export type ComponentTypeBody =
  | { readonly record: readonly ComponentField[] }
  /** JSON name to the kebab-case name jco uses. */
  | { readonly enum: Readonly<Record<string, string>> }
  | { readonly variant: readonly ComponentCase[] };

/** One function of an interface the component imports or exports. */
export interface ComponentFunction {
  /** `<interface>.<function>` in camelCase, the JSON-RPC method of a remote interface. */
  readonly method: string;
  /** The WIT interface (`settings-validation`), as in `fdash:plugin/<interface>@<version>`. */
  readonly interface: string;
  /** The WIT function (`list-dir`), as jco names it in its async import and export lists. */
  readonly wit: string;
  /** Member of the interface object in TypeScript and in jco (`listDir`). */
  readonly func: string;
  readonly params: readonly ComponentType[];
  /** `null`: one-way. Otherwise `result<ok, plugin-error>`, `ok` `null` for `_`. */
  readonly result: { readonly ok: ComponentType | null } | null;
}

/** Records, enums and variants of the shared `types` interface. */
export const SHARED_COMPONENT_TYPES: Readonly<Record<string, ComponentTypeBody>> = {
  ErrorCode: {
    enum: {
      notFound: "not-found",
      alreadyExists: "already-exists",
      notADirectory: "not-a-directory",
      permissionDenied: "permission-denied",
      invalidInput: "invalid-input",
      unsupported: "unsupported",
      cancelled: "cancelled",
      timeout: "timeout",
      ioError: "io-error",
      pluginError: "plugin-error",
    },
  },
  PluginError: {
    record: [
      ["code", { ref: "ErrorCode" }],
      ["message", "string"],
      ["details", { option: "json" }],
    ],
  },
  Caller: {
    record: [
      ["userId", "string"],
      ["displayName", "string"],
    ],
  },
  CallInfo: {
    record: [
      ["id", "int"],
      ["caller", { ref: "Caller" }],
    ],
  },
  PathSegment: {
    variant: [
      ["text", "text", "string"],
      ["bytes", "bytes", "string"],
    ],
  },
  MountStep: {
    record: [
      ["source", { list: { ref: "PathSegment" } }],
      ["providerId", "string"],
    ],
  },
  VfsPath: {
    record: [
      ["rootId", "string"],
      ["mounts", { list: { ref: "MountStep" } }],
      ["segments", { list: { ref: "PathSegment" } }],
    ],
  },
  EntryKind: { enum: { file: "file", directory: "directory", symlink: "symlink", other: "other" } },
  Entry: {
    record: [
      ["name", { ref: "PathSegment" }],
      ["kind", { ref: "EntryKind" }],
      ["size", { option: "bigint" }],
      ["mtimeMs", { option: "bigint" }],
      ["childCount", { option: "int" }],
    ],
  },
  Listing: {
    record: [
      ["entries", { list: { ref: "Entry" } }],
      ["cursor", { option: "string" }],
    ],
  },
  ConflictPolicy: {
    enum: {
      ask: "ask",
      overwrite: "overwrite",
      skip: "skip",
      rename: "rename",
      overwriteIfNewer: "overwrite-if-newer",
    },
  },
  MkdirOp: { record: [["path", { ref: "VfsPath" }]] },
  TransferOp: {
    record: [
      ["from", { ref: "VfsPath" }],
      ["to", { ref: "VfsPath" }],
    ],
  },
  RenameOp: {
    record: [
      ["path", { ref: "VfsPath" }],
      ["newName", { ref: "PathSegment" }],
    ],
  },
  DeleteOp: { record: [["path", { ref: "VfsPath" }]] },
  FileContent: {
    variant: [
      ["text", "text", "string"],
      ["base64", "base64", "string"],
    ],
  },
  WriteFileOp: {
    record: [
      ["path", { ref: "VfsPath" }],
      ["content", { ref: "FileContent" }],
    ],
  },
  PluginOperationOp: {
    record: [
      ["operationId", "string"],
      ["input", "json"],
      ["inputs", { list: { ref: "VfsPath" } }],
      ["declaredOutputs", { list: { ref: "VfsPath" } }],
    ],
  },
  Operation: {
    variant: [
      ["mkdir", "mkdir", { ref: "MkdirOp" }],
      ["copy", "copy", { ref: "TransferOp" }],
      ["move", "move", { ref: "TransferOp" }],
      ["rename", "rename", { ref: "RenameOp" }],
      ["delete", "delete", { ref: "DeleteOp" }],
      ["writeFile", "write-file", { ref: "WriteFileOp" }],
      ["pluginOperation", "plugin-operation", { ref: "PluginOperationOp" }],
    ],
  },
  TargetPath: { record: [["segments", { list: { ref: "PathSegment" } }]] },
  TemplateOperation: {
    record: [
      ["operationId", "string"],
      ["input", "json"],
      ["inputs", { list: { ref: "VfsPath" } }],
      ["declaredOutputs", { list: { ref: "TargetPath" } }],
    ],
  },
  PlanTemplate: {
    record: [
      ["title", "string"],
      ["operations", { list: { ref: "TemplateOperation" } }],
      ["conflictPolicy", { ref: "ConflictPolicy" }],
    ],
  },
  Plan: {
    record: [
      ["title", "string"],
      ["operations", { list: { ref: "Operation" } }],
      ["conflictPolicy", { ref: "ConflictPolicy" }],
    ],
  },
  ColumnKind: { enum: { text: "text", number: "number", date: "date", badge: "badge" } },
  ReportColumn: {
    record: [
      ["id", "string"],
      ["title", "string"],
      ["kind", { ref: "ColumnKind" }],
    ],
  },
  Report: {
    record: [
      ["title", { option: "string" }],
      ["columns", { list: { ref: "ReportColumn" } }],
      ["rows", "json"],
    ],
  },
};
