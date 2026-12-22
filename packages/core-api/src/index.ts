/**
 * The transport-neutral core API (OQ-3 A): the wired core, a dispatcher keyed by route name, the
 * stream routes, the event protocol and the domain to wire mapping. Transports (HTTP in
 * apps/server, a future desktop IPC channel) depend on this entry; the Node adapters and the job
 * runtime use only `@fdash-app/core-api/wire`.
 */
export {
  type Core,
  type CoreDependencies,
  createCore,
  type PluginDependencies,
} from "./core/create-core.ts";
export type {
  ApiOutcome,
  ApiRequest,
  ApiResponse,
  JsonRouteName,
  RouteInput,
  StreamRouteName,
} from "./dispatch/api-types.ts";
export { type CoreApi, type CoreApiOptions, createCoreApi } from "./dispatch/core-api.ts";
export { JSON_ROUTE_NAMES, STREAM_ROUTE_NAMES } from "./dispatch/route-names.ts";
export type {
  EventSession,
  EventSessionOptions,
  EventSessions,
  EventSink,
  EventSource,
} from "./events/event-session.ts";
export type { ContentReader, StreamApi } from "./streams/stream-api.ts";
export type { RangePicker } from "./streams/stream-handlers.ts";
