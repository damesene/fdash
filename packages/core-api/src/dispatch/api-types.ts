import type { ApiError, RouteContract, RouteName, RouteResponse, Routes } from "@fdash-app/contracts";
import type { DomainError, Result, UserIdentity } from "@fdash-app/domain";
import type { z } from "zod";

/**
 * A request's parts as a transport received them, before any validation. Over HTTP they are the
 * path parameters, the query, the JSON body and two headers; an in-process transport (a desktop
 * shell) passes the same values as plain data.
 */
export interface ApiRequest {
  readonly params?: unknown;
  readonly query?: unknown;
  readonly body?: unknown;
  /**
   * The revision a change is based on (D2, ADR-0019; `If-Match` over HTTP): a revision number.
   * Any other value is a revision the transport could not read, and the request is refused.
   */
  readonly baseRevision?: unknown;
  /** Client-chosen key that makes a mutating request idempotent (B3, ADR-0017; `Idempotency-Key`). */
  readonly idempotencyKey?: unknown;
}

type Parsed<S> = S extends z.ZodType ? z.output<S> : undefined;

/** A request checked against its route contract, with the caller resolved. */
export interface RouteInput<C extends RouteContract> {
  readonly params: Parsed<C["params"]>;
  readonly query: Parsed<C["query"]>;
  readonly body: Parsed<C["body"]>;
  /** The caller; `undefined` only for routes whose contract says `identity: "none"`. */
  readonly identity: C["identity"] extends "none" ? undefined : UserIdentity;
  /**
   * The revision the change is based on (D2): always present when the contract says
   * `revision: "required"`, absent on an `"optional"` route when the request creates the item.
   */
  readonly baseRevision: C["revision"] extends "required" ? number : number | undefined;
  /** The idempotency key as sent; checked where the route uses it. */
  readonly idempotencyKey: unknown;
}

/** What a JSON route handler returns: the response body (as the schema's input) or an error. */
type RouteOutput<C extends RouteContract> = Result<
  C["response"] extends z.ZodType ? z.input<C["response"]> : null,
  DomainError
>;

/** The outcome a transport sends: a value, or the error body of the contracts (`ApiError`). */
export type ApiOutcome<T> =
  { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: ApiError };

/** Routes whose body is raw bytes (F-19): the transport streams them around the core API. */
export type StreamRouteName = {
  [N in RouteName]: Routes[N] extends { readonly streaming: "request" | "response" } ? N : never;
}[RouteName];

/** Routes with JSON (or no) bodies, served entirely by `CoreApi.handle`. */
export type JsonRouteName = Exclude<RouteName, StreamRouteName>;

/** The validated response of a JSON route, `null` for a route that answers without a body. */
export type ApiResponse<N extends RouteName> = RouteResponse<Routes[N]>;

export type RouteHandler<N extends RouteName> = (
  input: RouteInput<Routes[N]>,
) => Promise<RouteOutput<Routes[N]>> | RouteOutput<Routes[N]>;

/** One handler per JSON route: a route contract without a handler does not compile. */
export type JsonHandlers = { readonly [N in JsonRouteName]: RouteHandler<N> };
