// Generated from packages/contracts/wit by tooling/wit-codegen (ADR-0023). Do not edit:
// change the WIT and run `pnpm gen:plugin-runtime`.

import { z } from "zod";
import type { RuntimeMethod } from "./plugin-runtime-methods.ts";
import {
  ActionSchema,
  ActivationSchema,
  CallInfoSchema,
  ColumnEntrySchema,
  CommandRequestSchema,
  EntrySchema,
  HelloReplySchema,
  HostEventSchema,
  HostHelloSchema,
  JsonValueSchema,
  ListingSchema,
  MountIdSchema,
  MountInfoSchema,
  MountRequestSchema,
  OperationRequestSchema,
  PathSegmentSchema,
  RenditionRequestSchema,
  RenditionSchema,
  SettingProblemSchema,
  StreamIdSchema,
  TaskRequestSchema,
  TaskResultSchema,
} from "./plugin-runtime-schemas.ts";

/** Named parameters of `lifecycle.hello`. */
export const LifecycleHelloParamsSchema = z.object({
  hello: HostHelloSchema,
});
/** Result of `lifecycle.hello` when it succeeds. */
export const LifecycleHelloResultSchema = HelloReplySchema;

/** Named parameters of `lifecycle.activate`. */
export const LifecycleActivateParamsSchema = z.object({
  activation: ActivationSchema,
});
/** Result of `lifecycle.activate` when it succeeds. */
export const LifecycleActivateResultSchema = z.null();

/** Named parameters of `lifecycle.deactivate`. */
export const LifecycleDeactivateParamsSchema = z.object({});
/** Result of `lifecycle.deactivate` when it succeeds. */
export const LifecycleDeactivateResultSchema = z.null();

/** Named parameters of `events.deliver`. */
export const EventsDeliverParamsSchema = z.object({
  event: HostEventSchema,
});

/** Named parameters of `commands.invoke`. */
export const CommandsInvokeParamsSchema = z.object({
  call: CallInfoSchema,
  request: CommandRequestSchema,
});
/** Result of `commands.invoke` when it succeeds. */
export const CommandsInvokeResultSchema = ActionSchema;

/** Named parameters of `columns.compute`. */
export const ColumnsComputeParamsSchema = z.object({
  call: CallInfoSchema,
  columnId: z.string(),
  entries: z.array(ColumnEntrySchema),
});
/** Result of `columns.compute` when it succeeds. */
export const ColumnsComputeResultSchema = z.array(JsonValueSchema);

/** Named parameters of `settings-validation.validate`. */
export const SettingsValidationValidateParamsSchema = z.object({
  call: CallInfoSchema,
  settings: JsonValueSchema,
});
/** Result of `settings-validation.validate` when it succeeds. */
export const SettingsValidationValidateResultSchema = z.array(SettingProblemSchema);

/** Named parameters of `tasks.run`. */
export const TasksRunParamsSchema = z.object({
  call: CallInfoSchema,
  request: TaskRequestSchema,
});
/** Result of `tasks.run` when it succeeds. */
export const TasksRunResultSchema = TaskResultSchema;

/** Named parameters of `vfs.open`. */
export const VfsOpenParamsSchema = z.object({
  call: CallInfoSchema,
  request: MountRequestSchema,
});
/** Result of `vfs.open` when it succeeds. */
export const VfsOpenResultSchema = MountInfoSchema;

/** Named parameters of `vfs.stat`. */
export const VfsStatParamsSchema = z.object({
  call: CallInfoSchema,
  mount: MountIdSchema,
  path: z.array(PathSegmentSchema),
});
/** Result of `vfs.stat` when it succeeds. */
export const VfsStatResultSchema = EntrySchema;

/** Named parameters of `vfs.list-dir`. */
export const VfsListDirParamsSchema = z.object({
  call: CallInfoSchema,
  mount: MountIdSchema,
  path: z.array(PathSegmentSchema),
  cursor: z.string().optional(),
});
/** Result of `vfs.list-dir` when it succeeds. */
export const VfsListDirResultSchema = ListingSchema;

/** Named parameters of `vfs.read`. */
export const VfsReadParamsSchema = z.object({
  call: CallInfoSchema,
  mount: MountIdSchema,
  path: z.array(PathSegmentSchema),
  offset: z.int().min(0).optional(),
  length: z.int().min(0).optional(),
});
/** Result of `vfs.read` when it succeeds. */
export const VfsReadResultSchema = StreamIdSchema;

/** Named parameters of `vfs.close`. */
export const VfsCloseParamsSchema = z.object({
  call: CallInfoSchema,
  mount: MountIdSchema,
});
/** Result of `vfs.close` when it succeeds. */
export const VfsCloseResultSchema = z.null();

/** Named parameters of `operations.run`. */
export const OperationsRunParamsSchema = z.object({
  call: CallInfoSchema,
  request: OperationRequestSchema,
});
/** Result of `operations.run` when it succeeds. */
export const OperationsRunResultSchema = z.null();

/** Named parameters of `renditions.render`. */
export const RenditionsRenderParamsSchema = z.object({
  call: CallInfoSchema,
  request: RenditionRequestSchema,
});
/** Result of `renditions.render` when it succeeds. */
export const RenditionsRenderResultSchema = RenditionSchema;

/** Requests and notifications the host sends to a plugin, by method name. */
export const GUEST_METHODS = {
  "lifecycle.hello": {
    interface: "lifecycle",
    func: "hello",
    params: ["hello"],
    paramsSchema: LifecycleHelloParamsSchema,
    resultSchema: LifecycleHelloResultSchema,
  },
  /** Plugin host only, once after `hello`, before any other call. */
  "lifecycle.activate": {
    interface: "lifecycle",
    func: "activate",
    params: ["activation"],
    paramsSchema: LifecycleActivateParamsSchema,
    resultSchema: LifecycleActivateResultSchema,
  },
  /** Before the host stops (idle shutdown, disable, restart); short. */
  "lifecycle.deactivate": {
    interface: "lifecycle",
    func: "deactivate",
    params: [],
    paramsSchema: LifecycleDeactivateParamsSchema,
    resultSchema: LifecycleDeactivateResultSchema,
  },
  /** One-way. */
  "events.deliver": {
    interface: "events",
    func: "deliver",
    params: ["event"],
    paramsSchema: EventsDeliverParamsSchema,
    resultSchema: null,
  },
  "commands.invoke": {
    interface: "commands",
    func: "invoke",
    params: ["call", "request"],
    paramsSchema: CommandsInvokeParamsSchema,
    resultSchema: CommandsInvokeResultSchema,
  },
  /** One value per entry, in order; JSON `null` for none. */
  "columns.compute": {
    interface: "columns",
    func: "compute",
    params: ["call", "columnId", "entries"],
    paramsSchema: ColumnsComputeParamsSchema,
    resultSchema: ColumnsComputeResultSchema,
  },
  /** An empty list accepts the settings. */
  "settingsValidation.validate": {
    interface: "settingsValidation",
    func: "validate",
    params: ["call", "settings"],
    paramsSchema: SettingsValidationValidateParamsSchema,
    resultSchema: SettingsValidationValidateResultSchema,
  },
  "tasks.run": {
    interface: "tasks",
    func: "run",
    params: ["call", "request"],
    paramsSchema: TasksRunParamsSchema,
    resultSchema: TasksRunResultSchema,
  },
  "vfs.open": {
    interface: "vfs",
    func: "open",
    params: ["call", "request"],
    paramsSchema: VfsOpenParamsSchema,
    resultSchema: VfsOpenResultSchema,
  },
  /** `path` is relative to the mount's root; empty for the root itself. */
  "vfs.stat": {
    interface: "vfs",
    func: "stat",
    params: ["call", "mount", "path"],
    paramsSchema: VfsStatParamsSchema,
    resultSchema: VfsStatResultSchema,
  },
  "vfs.listDir": {
    interface: "vfs",
    func: "listDir",
    params: ["call", "mount", "path", "cursor"],
    paramsSchema: VfsListDirParamsSchema,
    resultSchema: VfsListDirResultSchema,
  },
  /**
   * The bytes of a file, from `offset`, at most `length`, on a stream the plugin opened with
   * `bytes.open` for this call (announced at once, so the host reads while the plugin writes).
   */
  "vfs.read": {
    interface: "vfs",
    func: "read",
    params: ["call", "mount", "path", "offset", "length"],
    paramsSchema: VfsReadParamsSchema,
    resultSchema: VfsReadResultSchema,
  },
  "vfs.close": {
    interface: "vfs",
    func: "close",
    params: ["call", "mount"],
    paramsSchema: VfsCloseParamsSchema,
    resultSchema: VfsCloseResultSchema,
  },
  "operations.run": {
    interface: "operations",
    func: "run",
    params: ["call", "request"],
    paramsSchema: OperationsRunParamsSchema,
    resultSchema: OperationsRunResultSchema,
  },
  "renditions.render": {
    interface: "renditions",
    func: "render",
    params: ["call", "request"],
    paramsSchema: RenditionsRenderParamsSchema,
    resultSchema: RenditionsRenderResultSchema,
  },
} as const satisfies Readonly<Record<string, RuntimeMethod>>;
