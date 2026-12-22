import type { RequestMeta } from "@fdash-app/application";
import {
  API_PREFIX,
  type ApiError,
  IDEMPOTENCY_KEY_HEADER,
  parseRevisionTag,
  type Routes,
  revisionTag,
  routes,
} from "@fdash-app/contracts";
import type {
  ApiOutcome,
  ApiRequest,
  CoreApi,
  JsonRouteName,
  RouteInput,
  StreamRouteName,
} from "@fdash-app/core-api";
import type { DomainError } from "@fdash-app/domain";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { HTTP_STATUS_BY_CODE } from "./http-status.ts";
import { checkMutatingRequest } from "./request-guard.ts";

export interface HttpContext {
  /** The transport-neutral core API every route is served by. */
  readonly api: CoreApi;
  readonly publicUrl: string | null;
}

/**
 * Registers a JSON route of the contracts: the CSRF and Origin rules for mutating routes here, then
 * the core API validates the request, resolves the caller and answers; this layer only maps the
 * outcome to a status, an `ETag` and a body.
 */
export function registerRoute(app: FastifyInstance, context: HttpContext, name: JsonRouteName): void {
  const contract = routes[name];
  app.route({
    method: contract.method,
    url: `${API_PREFIX}${contract.path}`,
    ...("bodyLimitBytes" in contract ? { bodyLimit: contract.bodyLimitBytes } : {}),
    handler: async (request, reply) => {
      const rejected = contract.mutating ? checkMutatingRequest(request, context.publicUrl) : undefined;
      if (rejected !== undefined) return sendError(reply, rejected, context);
      const outcome = await context.api.handle(name, apiRequest(request), requestMeta(request));
      if (!outcome.ok) return sendApiError(reply, outcome.error);
      if (contract.response === null) return reply.code(204).send();
      const revision = (outcome.value as { revision?: unknown } | null)?.revision;
      if (typeof revision === "number") {
        reply.header("etag", revisionTag(revision));
      }
      return reply.code(200).send(outcome.value);
    },
  });
}

/**
 * Validates a stream route's request as JSON routes are (the CSRF and Origin rules, then the core
 * API), for routes registered by hand because their bodies are raw bytes.
 */
export async function prepareRequest<N extends StreamRouteName>(
  request: FastifyRequest,
  context: HttpContext,
  name: N,
): Promise<ApiOutcome<RouteInput<Routes[N]>>> {
  if (routes[name].mutating) {
    const rejected = checkMutatingRequest(request, context.publicUrl);
    if (rejected !== undefined) return { ok: false, error: context.api.errorBody(rejected) };
  }
  return context.api.prepare(name, apiRequest(request), requestMeta(request));
}

/** A request's parts for the core API: the If-Match revision and the idempotency key from headers. */
function apiRequest(request: FastifyRequest): ApiRequest {
  const ifMatch = request.headers["if-match"];
  const idempotencyKey = request.headers[IDEMPOTENCY_KEY_HEADER];
  return {
    params: request.params,
    query: request.query,
    body: request.body,
    // A header that is not one revision tag is passed on as it is, and refused by the core API.
    ...(ifMatch === undefined
      ? {}
      : { baseRevision: (typeof ifMatch === "string" ? parseRevisionTag(ifMatch) : undefined) ?? ifMatch }),
    ...(idempotencyKey === undefined ? {} : { idempotencyKey }),
  };
}

/** What the identity provider may read from a request: its headers and the peer address. */
export function requestMeta(request: FastifyRequest): RequestMeta {
  return { headers: headerLists(request.headers), remoteAddress: request.ip };
}

export function sendError(reply: FastifyReply, error: DomainError, context: HttpContext): FastifyReply {
  return sendApiError(reply, context.api.errorBody(error));
}

/** Sends an error body of the contracts with the status of its code (brief 5.5). */
export function sendApiError(reply: FastifyReply, error: ApiError): FastifyReply {
  return reply.code(HTTP_STATUS_BY_CODE[error.error.code]).send(error);
}

/** Request headers as lists, the form `IdentityProvider.identify` takes. */
function headerLists(headers: FastifyRequest["headers"]): Record<string, readonly string[]> {
  const lists: Record<string, readonly string[]> = {};
  for (const [name, value] of Object.entries(headers)) {
    if (value !== undefined) {
      lists[name] = Array.isArray(value) ? value : [value];
    }
  }
  return lists;
}
