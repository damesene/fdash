import type { z } from "zod";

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
  /** True for requests that change state; they require the CSRF header and an Origin check. */
  readonly mutating: boolean;
  /**
   * `"none"` for routes that must answer without resolving a user (the health check, brief 9).
   * Default: the identity is required.
   */
  readonly identity?: "none";
}

export const API_PREFIX = "/api/v1";

/** Header every mutating request must carry (CSRF protection). */
export const CSRF_HEADER = "x-fdash";
export const CSRF_HEADER_VALUE = "1";

/** Body type of a successful response of a route, as the client receives it after validation. */
export type RouteResponse<C extends RouteContract> = C["response"] extends z.ZodType
  ? z.output<C["response"]>
  : null;

/**
 * Optional header of mutating requests (B3): a client-chosen key, unique per user action. A repeat
 * with the same key and request returns the original result for a limited time instead of acting
 * again; the same key with a different request is refused with `CONFLICT`.
 */
export const IDEMPOTENCY_KEY_HEADER = "idempotency-key";
export const IDEMPOTENCY_KEY_PATTERN = /^[A-Za-z0-9_-]{8,128}$/;
