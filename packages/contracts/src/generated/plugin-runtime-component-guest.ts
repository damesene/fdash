// Generated from packages/contracts/wit by tooling/wit-codegen (ADR-0023). Do not edit:
// change the WIT and run `pnpm gen:plugin-runtime`.

import type { ComponentFunction, ComponentTypeBody } from "./plugin-runtime-component-types.ts";

/** Records, enums and variants of the guest interfaces. */
export const GUEST_COMPONENT_TYPES: Readonly<Record<string, ComponentTypeBody>> = {
  RunContext: { enum: { host: "host", task: "task", sandbox: "sandbox" } },
  HostHello: {
    record: [
      ["hostVersion", "string"],
      ["sdkVersions", { list: "string" }],
      ["capabilities", { list: "string" }],
      ["context", { ref: "RunContext" }],
      ["pluginId", "string"],
    ],
  },
  HelloReply: {
    record: [
      ["sdkVersion", "string"],
      ["requires", { list: "string" }],
      ["uses", { list: "string" }],
    ],
  },
  Activation: { record: [["event", "string"]] },
  HostEvent: {
    record: [
      ["name", "string"],
      ["payload", { option: "json" }],
    ],
  },
  CommandRequest: {
    record: [
      ["commandId", "string"],
      ["selection", { list: { ref: "VfsPath" } }],
      ["cwd", { option: { ref: "VfsPath" } }],
      ["layout", "string"],
      ["pointer", "string"],
      ["formValues", { option: "json" }],
      ["formContext", { option: "json" }],
    ],
  },
  MessageLevel: { enum: { info: "info", warning: "warning", error: "error" } },
  Message: {
    record: [
      ["level", { ref: "MessageLevel" }],
      ["text", "string"],
    ],
  },
  FormRequest: {
    record: [
      ["title", "string"],
      ["schema", "json"],
      ["initialValues", { option: "json" }],
      ["submitCommand", "string"],
      ["context", { option: "json" }],
    ],
  },
  TaskStart: {
    record: [
      ["taskId", "string"],
      ["input", "json"],
      ["label", { option: "string" }],
    ],
  },
  Action: {
    variant: [
      ["none", "none", null],
      ["showMessage", "show-message", { ref: "Message" }],
      ["openForm", "open-form", { ref: "FormRequest" }],
      ["startTask", "start-task", { ref: "TaskStart" }],
      ["submitPlan", "submit-plan", { ref: "Plan" }],
      ["openPath", "open-path", { ref: "VfsPath" }],
      ["createDraft", "create-draft", { ref: "PlanTemplate" }],
    ],
  },
  ColumnEntry: {
    record: [
      ["path", { ref: "VfsPath" }],
      ["kind", { ref: "EntryKind" }],
      ["size", { option: "bigint" }],
      ["mtimeMs", { option: "bigint" }],
    ],
  },
  SettingProblem: {
    record: [
      ["key", "string"],
      ["message", "string"],
    ],
  },
  TaskRequest: {
    record: [
      ["taskId", "string"],
      ["input", "json"],
    ],
  },
  TaskResult: {
    record: [
      ["plan", { option: { ref: "Plan" } }],
      ["report", { option: { ref: "Report" } }],
    ],
  },
  MountRequest: {
    record: [
      ["mount", "int"],
      ["providerId", "string"],
      ["sourceName", { ref: "PathSegment" }],
      ["sourceSize", "bigint"],
    ],
  },
  MountInfo: { record: [["root", { option: { ref: "Listing" } }]] },
  OutputKind: { enum: { file: "file", directory: "directory", download: "download" } },
  OperationRequest: {
    record: [
      ["operationId", "string"],
      ["input", "json"],
      ["inputs", { list: { ref: "VfsPath" } }],
      ["outputs", { list: { ref: "VfsPath" } }],
      ["outputKind", { ref: "OutputKind" }],
    ],
  },
  RasterFormat: { enum: { webp: "webp", jpeg: "jpeg", png: "png" } },
  RenditionRequest: {
    record: [
      ["renditionId", "string"],
      ["source", "int"],
      ["sourceName", { ref: "PathSegment" }],
      ["sourceSize", "bigint"],
      ["maxEdge", "int"],
      ["formats", { list: { ref: "RasterFormat" } }],
    ],
  },
  Placeholder: {
    record: [
      ["format", "string"],
      ["value", "string"],
    ],
  },
  PixelSize: {
    record: [
      ["width", "int"],
      ["height", "int"],
    ],
  },
  Rendition: {
    record: [
      ["format", { ref: "RasterFormat" }],
      ["width", "int"],
      ["height", "int"],
      ["sourceSize", { option: { ref: "PixelSize" } }],
      ["placeholder", { option: { ref: "Placeholder" } }],
      ["bytes", "int"],
    ],
  },
};

/** Functions of the guest interfaces, which a component exports. */
export const COMPONENT_EXPORTS: readonly ComponentFunction[] = [
  {
    method: "lifecycle.hello",
    interface: "lifecycle",
    wit: "hello",
    func: "hello",
    params: [{ ref: "HostHello" }],
    result: { ok: { ref: "HelloReply" } },
  },
  {
    method: "lifecycle.activate",
    interface: "lifecycle",
    wit: "activate",
    func: "activate",
    params: [{ ref: "Activation" }],
    result: { ok: null },
  },
  {
    method: "lifecycle.deactivate",
    interface: "lifecycle",
    wit: "deactivate",
    func: "deactivate",
    params: [],
    result: { ok: null },
  },
  {
    method: "events.deliver",
    interface: "events",
    wit: "deliver",
    func: "deliver",
    params: [{ ref: "HostEvent" }],
    result: null,
  },
  {
    method: "commands.invoke",
    interface: "commands",
    wit: "invoke",
    func: "invoke",
    params: [{ ref: "CallInfo" }, { ref: "CommandRequest" }],
    result: { ok: { ref: "Action" } },
  },
  {
    method: "columns.compute",
    interface: "columns",
    wit: "compute",
    func: "compute",
    params: [{ ref: "CallInfo" }, "string", { list: { ref: "ColumnEntry" } }],
    result: { ok: { list: "json" } },
  },
  {
    method: "settingsValidation.validate",
    interface: "settings-validation",
    wit: "validate",
    func: "validate",
    params: [{ ref: "CallInfo" }, "json"],
    result: { ok: { list: { ref: "SettingProblem" } } },
  },
  {
    method: "tasks.run",
    interface: "tasks",
    wit: "run",
    func: "run",
    params: [{ ref: "CallInfo" }, { ref: "TaskRequest" }],
    result: { ok: { ref: "TaskResult" } },
  },
  {
    method: "vfs.open",
    interface: "vfs",
    wit: "open",
    func: "open",
    params: [{ ref: "CallInfo" }, { ref: "MountRequest" }],
    result: { ok: { ref: "MountInfo" } },
  },
  {
    method: "vfs.stat",
    interface: "vfs",
    wit: "stat",
    func: "stat",
    params: [{ ref: "CallInfo" }, "int", { list: { ref: "PathSegment" } }],
    result: { ok: { ref: "Entry" } },
  },
  {
    method: "vfs.listDir",
    interface: "vfs",
    wit: "list-dir",
    func: "listDir",
    params: [{ ref: "CallInfo" }, "int", { list: { ref: "PathSegment" } }, { option: "string" }],
    result: { ok: { ref: "Listing" } },
  },
  {
    method: "vfs.read",
    interface: "vfs",
    wit: "read",
    func: "read",
    params: [
      { ref: "CallInfo" },
      "int",
      { list: { ref: "PathSegment" } },
      { option: "bigint" },
      { option: "bigint" },
    ],
    result: { ok: "int" },
  },
  {
    method: "vfs.close",
    interface: "vfs",
    wit: "close",
    func: "close",
    params: [{ ref: "CallInfo" }, "int"],
    result: { ok: null },
  },
  {
    method: "operations.run",
    interface: "operations",
    wit: "run",
    func: "run",
    params: [{ ref: "CallInfo" }, { ref: "OperationRequest" }],
    result: { ok: null },
  },
  {
    method: "renditions.render",
    interface: "renditions",
    wit: "render",
    func: "render",
    params: [{ ref: "CallInfo" }, { ref: "RenditionRequest" }],
    result: { ok: { ref: "Rendition" } },
  },
];
