import type { IdempotencyCache } from "@fdash/application";
import {
  API_PREFIX,
  IDEMPOTENCY_KEY_HEADER,
  IDEMPOTENCY_KEY_PATTERN,
  type RouteContract,
} from "@fdash/contracts";
import { type DomainError, domainError, type Result, type UserIdentity } from "@fdash/domain";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { z } from "zod";
import type { Core } from "../../core/bootstrap.ts";
import { HTTP_STATUS_BY_CODE, toApiError } from "./error-mapping.ts";
import { checkMutatingRequest } from "./request-guard.ts";

type Parsed<S> = S extends z.ZodType ? z.output<S> : undefined;

export interface RouteInput<C extends RouteContract> {
  readonly params: Parsed<C["params"]>;
  readonly query: Parsed<C["query"]>;
  readonly body: Parsed<C["body"]>;
  /** The caller; `undefined` only for routes whose contract says `identity: "none"`. */
  readonly identity: C["identity"] extends "none" ? undefined : UserIdentity;
}

/** What a JSON route handler returns: the response body (as the schema's input) or an error. */
export type RouteOutput<C extends RouteContract> = Result<
  C["response"] extends z.ZodType ? z.input<C["response"]> : null,
  DomainError
>;

export interface HttpContext {
  readonly core: Core;
  readonly publicUrl: string | null;
  /** OS locations of the roots, redacted from error responses (`toApiError`). */
  readonly osPaths: readonly string[];
  /** Outcomes of mutating requests by idempotency key (B3). */
  readonly idempotency: IdempotencyCache<unknown>;
}

/**
 * Registers a JSON route from its contract: validates params, query and body, enforces the CSRF and
 * Origin rules for mutating routes, resolves the identity, and validates the response before
 * sending it, so both sides of the wire are checked against the same schema.
 */
export function registerRoute<C extends RouteContract>(
  app: FastifyInstance,
  context: HttpContext,
  contract: C,
  handler: (input: RouteInput<C>) => Promise<RouteOutput<C>> | RouteOutput<C>,
): void {
  app.route({
    method: contract.method,
    url: `${API_PREFIX}${contract.path}`,
    handler: async (request, reply) => {
      const prepared = await prepare(request, context, contract);
      if (!prepared.ok) {
        return sendError(reply, prepared.error, context);
      }
      const output = await runIdempotent(request, context, contract, prepared.value, handler);
      if (!output.ok) {
        return sendError(reply, output.error, context);
      }
      if (contract.response === null) {
        return reply.code(204).send();
      }
      const checked = contract.response.safeParse(output.value);
      if (!checked.success) {
        context.core.logger.error("Response does not match its contract", {
          route: contract.path,
          issues: checked.error.issues.map((issue) => issue.message),
        });
        return sendError(
          reply,
          domainError("PROTOCOL_ERROR", "Internal response validation failed"),
          context,
        );
      }
      return reply.code(200).send(checked.data);
    },
  });
}

/**
 * Runs a mutating handler at most once per idempotency key (B3): a repeat with the same key, user,
 * route and request gets the original outcome; without the header the handler simply runs.
 */
async function runIdempotent<C extends RouteContract>(
  request: FastifyRequest,
  context: HttpContext,
  contract: C,
  input: RouteInput<C>,
  handler: (input: RouteInput<C>) => Promise<RouteOutput<C>> | RouteOutput<C>,
): Promise<RouteOutput<C>> {
  const header = request.headers[IDEMPOTENCY_KEY_HEADER];
  if (!contract.mutating || header === undefined) {
    return handler(input);
  }
  if (typeof header !== "string" || !IDEMPOTENCY_KEY_PATTERN.test(header)) {
    return { ok: false, error: domainError("VALIDATION_ERROR", "Invalid idempotency key") };
  }
  const { identity, ...parts } = input as RouteInput<C> & { identity?: UserIdentity };
  const scope = `${identity?.id ?? ""} ${contract.method} ${contract.path}`;
  const result = await context.idempotency.run(scope, header, JSON.stringify(parts), async () =>
    handler(input),
  );
  return (result.ok ? result.value : result) as RouteOutput<C>;
}

async function prepare<C extends RouteContract>(
  request: FastifyRequest,
  context: HttpContext,
  contract: C,
): Promise<Result<RouteInput<C>, DomainError>> {
  if (contract.mutating) {
    const rejected = checkMutatingRequest(request, context.publicUrl);
    if (rejected !== undefined) {
      return { ok: false, error: rejected };
    }
  }
  let identity: UserIdentity | undefined;
  if (contract.identity !== "none") {
    const identified = await context.core.identity.identify({
      headers: headerLists(request.headers),
      remoteAddress: request.ip,
    });
    if (!identified.ok) {
      return identified;
    }
    identity = identified.value;
  }
  const params = parsePart(contract.params, request.params, "params");
  if (!params.ok) return params;
  const query = parsePart(contract.query, request.query, "query");
  if (!query.ok) return query;
  const body = parsePart(contract.body, request.body, "body");
  if (!body.ok) return body;
  return {
    ok: true,
    value: {
      params: params.value,
      query: query.value,
      body: body.value,
      identity,
    } as RouteInput<C>,
  };
}

function parsePart(
  schema: z.ZodType | undefined,
  value: unknown,
  part: string,
): Result<unknown, DomainError> {
  if (schema === undefined) {
    return { ok: true, value: undefined };
  }
  const parsed = schema.safeParse(value ?? {});
  if (parsed.success) {
    return { ok: true, value: parsed.data };
  }
  return {
    ok: false,
    error: domainError("VALIDATION_ERROR", `Invalid request ${part}`, {
      issues: parsed.error.issues.map((issue) => ({ path: issue.path.join("."), message: issue.message })),
    }),
  };
}

export function sendError(reply: FastifyReply, error: DomainError, context: HttpContext): FastifyReply {
  if (error.code === "PERMISSION_DENIED") {
    context.core.logger.warn("Request rejected", { reason: error.message, details: error.details ?? {} });
  }
  return reply.code(HTTP_STATUS_BY_CODE[error.code]).send(toApiError(error, context.osPaths));
}

function headerLists(headers: FastifyRequest["headers"]): Record<string, readonly string[]> {
  const lists: Record<string, readonly string[]> = {};
  for (const [name, value] of Object.entries(headers)) {
    if (value !== undefined) {
      lists[name] = Array.isArray(value) ? value : [value];
    }
  }
  return lists;
}
