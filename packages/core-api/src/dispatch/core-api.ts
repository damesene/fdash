import { type Clock, IdempotencyCache, type RequestMeta } from "@fdash-app/application";
import { type ApiError, type RouteContract, type Routes, routes } from "@fdash-app/contracts";
import type { DomainError, Result, UserIdentity } from "@fdash-app/domain";
import type { Core } from "../core/create-core.ts";
import { createEventSessions, type EventSessions } from "../events/event-session.ts";
import { createStreamApi, type StreamApi } from "../streams/stream-api.ts";
import { createStreamHandlers } from "../streams/stream-handlers.ts";
import { ApiErrors } from "./api-errors.ts";
import type {
  ApiOutcome,
  ApiRequest,
  ApiResponse,
  JsonRouteName,
  RouteHandler,
  RouteInput,
  StreamRouteName,
} from "./api-types.ts";
import { runIdempotent } from "./idempotency.ts";
import { createJsonHandlers } from "./json-handlers.ts";
import { prepareInput } from "./prepare.ts";

export interface CoreApiOptions {
  /** Build version of the deployed application, answered by `GET /health`. */
  readonly version: string;
  /** OS locations of the configured roots; redacted from error bodies as a safety net. */
  readonly osPaths?: readonly string[];
  /** Time source for the lifetime of idempotency keys. */
  readonly clock: Clock;
}

/**
 * The transport-neutral core API (OQ-3 A): every route of the contracts, served the same way for
 * every transport. A transport (HTTP in apps/server, a future desktop IPC channel) only turns its
 * requests into `ApiRequest` and `RequestMeta` and its answers back into its own framing.
 */
export interface CoreApi {
  /**
   * Serves a JSON route: validates the request against its contract, resolves the caller through
   * the `IdentityProvider`, runs a mutating request at most once per idempotency key, calls the use
   * case, maps the result to its DTO and checks the response against the contract.
   */
  handle<N extends JsonRouteName>(
    name: N,
    request: ApiRequest,
    meta: RequestMeta,
  ): Promise<ApiOutcome<ApiResponse<N>>>;
  /** Validates a stream route's request and resolves its caller, as `handle` does; `streams` serves it. */
  prepare<N extends StreamRouteName>(
    name: N,
    request: ApiRequest,
    meta: RequestMeta,
  ): Promise<ApiOutcome<RouteInput<Routes[N]>>>;
  readonly streams: StreamApi;
  /** Core events for one client connection (`WS /api/v1/events` over HTTP). */
  readonly events: EventSessions;
  /** The caller of a request that has no route contract (an event connection). */
  identify(meta: RequestMeta): Promise<ApiOutcome<UserIdentity>>;
  /** The error body of a failure the transport detects itself (CSRF, malformed framing). */
  errorBody(error: DomainError): ApiError;
}

/** Idempotency keys live this long (B3); retries after a lost response come within seconds. */
const IDEMPOTENCY_TTL_MS = 10 * 60 * 1000;
const IDEMPOTENCY_MAX_KEYS = 10_000;

export function createCoreApi(core: Core, options: CoreApiOptions): CoreApi {
  const osPaths = options.osPaths ?? [];
  const errors = new ApiErrors(core.logger, osPaths);
  const idempotency = new IdempotencyCache<unknown>({
    clock: options.clock,
    ttlMs: IDEMPOTENCY_TTL_MS,
    maxEntries: IDEMPOTENCY_MAX_KEYS,
  });
  const context = { core, version: options.version, osPaths };
  const handlers = createJsonHandlers(context);

  const run = async <N extends JsonRouteName>(
    name: N,
    request: ApiRequest,
    meta: RequestMeta,
  ): Promise<Result<unknown, DomainError>> => {
    const contract: RouteContract = routes[name];
    const prepared = await prepareInput(core.identity, contract, request, meta);
    if (!prepared.ok) return prepared;
    const input = prepared.value;
    const handler = handlers[name] as RouteHandler<N>;
    const work = async () => handler(input);
    // The fingerprint holds the request, not the caller or the key, which the scope already names.
    const { identity, idempotencyKey, ...parts } = input;
    const output = contract.mutating
      ? await runIdempotent(idempotency, { identity, contract }, idempotencyKey, JSON.stringify(parts), work)
      : await work();
    return output.ok ? errors.response(contract, output.value) : output;
  };

  return {
    handle: async (name, request, meta) =>
      errors.outcome(await run(name, request, meta)) as ApiOutcome<ApiResponse<typeof name>>,
    prepare: async (name, request, meta) =>
      errors.outcome(await prepareInput(core.identity, routes[name], request, meta)),
    streams: createStreamApi(createStreamHandlers(context, idempotency), errors),
    events: createEventSessions(core),
    identify: async (meta) => errors.outcome(await core.identity.identify(meta)),
    errorBody: (error) => errors.body(error),
  };
}
