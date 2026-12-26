import { z } from "zod";
import { IdSchema } from "../common.ts";

export type HttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

/**
 * One HTTP endpoint. Paths are relative to `/api/v1` and use `:name` for parameters. `response` is
 * the body of a successful response; endpoints without a body answer 204 and use `null`.
 */
export interface RouteContract {
  readonly method: HttpMethod;
  readonly path: string;
  readonly params?: z.ZodType;
  readonly query?: z.ZodType;
  readonly body?: z.ZodType;
  readonly response: z.ZodType | null;
  /**
   * Routes whose body is raw bytes, never JSON (F-19): `"response"` streams file content (with
   * `Range`), `"request"` takes an uploaded file as the body. Large binary data travels only this
   * way, directly over HTTP (ADR-0014). A `"response"` route has `response: null` because its body
   * has no schema; it does not answer 204.
   */
  readonly streaming?: "request" | "response";
  /**
   * Of a `"response"` route that answers JSON values, one on each line, as they come (`application/x-ndjson`): what
   * each of them is. The last one says how it ended; a body that ends without it was cut off.
   */
  readonly items?: z.ZodType;
  /** True for requests that change state; they require the CSRF header and an Origin check. */
  readonly mutating: boolean;
  /**
   * `"none"` for routes that must answer without resolving a user (the health check, brief 9).
   * Default: the identity is required.
   */
  readonly identity?: "none";
  /**
   * Optimistic concurrency for user data (D2, ADR-0019): the request names the revision it is based
   * on in `If-Match: "<revision>"`. `"required"`: a request without it is refused (400,
   * `details.reason: "ifMatchRequired"`);
   * `"optional"`: without it the request creates the item, which must not exist yet. A stale
   * revision is `CONFLICT` (409). Responses carrying a `revision` also send it as `ETag`.
   */
  readonly revision?: "required" | "optional";
  /**
   * Largest JSON body in bytes, when a route needs more than the server default of 1 MiB: plan and
   * draft requests that list many sources (G30).
   */
  readonly bodyLimitBytes?: number;
}

export const API_PREFIX = "/api/v1";

/** Body limit of routes that take a list of up to `MAX_PLAN_SOURCES` paths (G30). */
export const LARGE_BODY_LIMIT_BYTES = 32 * 1024 * 1024;

/** Header every mutating request must carry (CSRF protection). */
export const CSRF_HEADER = "x-fdash";
export const CSRF_HEADER_VALUE = "1";

/** The request body a client sends (the schema's input). */
export type RouteBody<C extends RouteContract> = C["body"] extends z.ZodType ? z.input<C["body"]> : never;

type Input<S> = S extends z.ZodType ? z.input<S> : undefined;

/**
 * One part of a request a client sends: required when the route's schema needs a value, optional
 * when all its fields are optional, absent when the route has no such schema.
 */
type RequestPart<K extends string, V> = [V] extends [undefined]
  ? { readonly [P in K]?: never }
  : Record<string, never> extends V
    ? { readonly [P in K]?: V }
    : { readonly [P in K]: V };

/** The revision a change is based on (`If-Match`), as the route's `revision` asks for it. */
type RevisionPart<C extends RouteContract> = C["revision"] extends "required"
  ? { readonly revision: number }
  : C["revision"] extends "optional"
    ? { readonly revision?: number }
    : { readonly revision?: never };

/**
 * What a client sends to call a route, typed from its contract (B7): path parameters, query and
 * body as their schemas' inputs, and the revision. A client derives its calls from the `routes`
 * table with this, so a new route needs no hand-written client method.
 */
export type RouteRequest<C extends RouteContract> = RequestPart<"params", Input<C["params"]>> &
  RequestPart<"query", Input<C["query"]>> &
  RequestPart<"body", Input<C["body"]>> &
  RevisionPart<C>;

/** Body type of a successful response of a route, as the client receives it after validation. */
export type RouteResponse<C extends RouteContract> = C["response"] extends z.ZodType
  ? z.output<C["response"]>
  : null;

/** One JSON value of the answer of a route that has `items`, as the client receives it after validation. */
export type RouteItem<C extends RouteContract> = C["items"] extends z.ZodType ? z.output<C["items"]> : never;

/**
 * Optional header of mutating requests (B3): a client-chosen key, unique per user action. A repeat
 * with the same key and request returns the original result for a limited time instead of acting
 * again; the same key with a different request is refused with `CONFLICT`.
 */
export const IDEMPOTENCY_KEY_HEADER = "idempotency-key";
export const IDEMPOTENCY_KEY_PATTERN = /^[A-Za-z0-9_-]{8,128}$/;

/** `ETag` and `If-Match` value of a revision: a strong entity tag, `"7"`. */
export function revisionTag(revision: number): string {
  return `"${revision}"`;
}

/** The revision in an `If-Match` header, or `undefined` when the header is not one revision tag. */
export function parseRevisionTag(header: string): number | undefined {
  const match = /^"(0|[1-9][0-9]{0,15})"$/.exec(header.trim());
  return match?.[1] === undefined ? undefined : Number(match[1]);
}

/** `:id` path parameters (tab sets, plans, jobs). */
export const IdParams = z.object({ id: IdSchema });
