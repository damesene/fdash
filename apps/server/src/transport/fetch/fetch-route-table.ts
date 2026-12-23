import type { RequestMeta } from "@fdash-app/application";
import { decodeQuery, IDEMPOTENCY_KEY_HEADER, parseRevisionTag, routes } from "@fdash-app/contracts";
import { type ApiRequest, STREAM_ROUTE_NAMES, type StreamRouteName } from "@fdash-app/core-api";

/** A stream route matched by a request's method and path below the API prefix. */
export interface MatchedRoute {
  readonly name: StreamRouteName;
  readonly params: Readonly<Record<string, string>>;
}

interface CompiledRoute {
  readonly name: StreamRouteName;
  readonly methods: readonly string[];
  readonly pattern: RegExp;
  readonly paramNames: readonly string[];
}

/**
 * The stream routes of the contracts as path patterns (`:name` is one segment, `*` the rest), so
 * the fetch transport routes exactly the paths the contracts and the HTTP server use. GET routes
 * also answer HEAD.
 */
const COMPILED: readonly CompiledRoute[] = STREAM_ROUTE_NAMES.map((name) => {
  const contract = routes[name];
  const paramNames: string[] = [];
  const source = contract.path
    .split("/")
    .map((segment) => {
      if (segment === "*") {
        paramNames.push("*");
        return "(.+)";
      }
      if (segment.startsWith(":")) {
        paramNames.push(segment.slice(1));
        return "([^/]+)";
      }
      return segment.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    })
    .join("/");
  const methods = contract.method === "GET" ? ["GET", "HEAD"] : [contract.method];
  return { name, methods, pattern: new RegExp(`^${source}$`), paramNames };
});

/** The stream route of `method` and `path` (below the API prefix), if any. */
export function matchStreamRoute(method: string, path: string): MatchedRoute | undefined {
  for (const route of COMPILED) {
    if (!route.methods.includes(method)) continue;
    const match = route.pattern.exec(path);
    if (match === null) continue;
    const params: Record<string, string> = {};
    for (const [index, name] of route.paramNames.entries()) {
      try {
        params[name] = decodeURIComponent(match[index + 1] ?? "");
      } catch {
        return undefined;
      }
    }
    return { name: route.name, params };
  }
  return undefined;
}

/**
 * A request's parts for the core API, as the HTTP transport reads them: the path parameters, the
 * strictly decoded query (G42; a malformed one is `undefined` and refused by the contract), the
 * `If-Match` revision and the idempotency key.
 */
export function apiRequestOf(
  url: URL,
  headers: Headers,
  params: Readonly<Record<string, string>>,
): ApiRequest {
  const ifMatch = headers.get("if-match");
  const idempotencyKey = headers.get(IDEMPOTENCY_KEY_HEADER);
  return {
    params,
    query: decodeQuery(url.search.slice(1)),
    ...(ifMatch === null ? {} : { baseRevision: parseRevisionTag(ifMatch) ?? ifMatch }),
    ...(idempotencyKey === null ? {} : { idempotencyKey }),
  };
}

/** What the identity provider may read from a request: its headers (no peer address here). */
export function requestMetaOf(headers: Headers): RequestMeta {
  const lists: Record<string, readonly string[]> = {};
  headers.forEach((value, name) => {
    lists[name] = [value];
  });
  return { headers: lists };
}
