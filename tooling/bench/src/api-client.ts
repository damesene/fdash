import {
  API_PREFIX,
  ApiErrorSchema,
  CSRF_HEADER,
  CSRF_HEADER_VALUE,
  encodeQuery,
  type RouteName,
  type RouteResponse,
  type Routes,
  routes,
} from "@fdash-app/contracts";

/** A request the core refused, with the error body of the contract (`ApiErrorSchema`). */
export class ApiCallError extends Error {
  readonly status: number;
  readonly code: string | undefined;

  constructor(route: string, status: number, code: string | undefined, message: string) {
    super(`${route}: HTTP ${status}${code === undefined ? "" : ` ${code}`}: ${message}`);
    this.status = status;
    this.code = code;
  }
}

export interface CallInput {
  readonly params?: Readonly<Record<string, string>>;
  readonly query?: Readonly<Record<string, string | undefined>>;
  readonly body?: unknown;
}

/** A timed JSON response: how long it took to the last byte and how many bytes the body had. */
export interface TimedResponse<T> {
  readonly value: T;
  readonly ms: number;
  readonly bytes: number;
  /** `Content-Encoding` of the response, when the core compressed it. */
  readonly encoding: string | undefined;
}

/**
 * The core's HTTP API, driven only through the route table of `@fdash-app/contracts`: method and
 * path come from the contract, every response is validated with the contract's schema, mutating
 * requests carry the CSRF header. Nothing here knows how a core is built.
 */
export class ApiClient {
  readonly origin: string;

  constructor(origin: string) {
    this.origin = origin.replace(/\/+$/, "");
  }

  /** The absolute URL of a route, with its parameters and query. */
  url(name: RouteName, input: CallInput = {}): string {
    let path: string = routes[name].path;
    for (const [key, value] of Object.entries(input.params ?? {})) {
      path = path.replace(`:${key}`, encodeURIComponent(value));
    }
    return `${this.origin}${API_PREFIX}${path}${encodeQuery(input.query ?? {})}`;
  }

  async call<N extends RouteName>(name: N, input: CallInput = {}): Promise<RouteResponse<Routes[N]>> {
    return (await this.timedCall(name, input)).value;
  }

  async timedCall<N extends RouteName>(
    name: N,
    input: CallInput = {},
  ): Promise<TimedResponse<RouteResponse<Routes[N]>>> {
    const route = routes[name];
    const headers: Record<string, string> = { accept: "application/json" };
    if (route.mutating) headers[CSRF_HEADER] = CSRF_HEADER_VALUE;
    if (input.body !== undefined) headers["content-type"] = "application/json";
    const started = performance.now();
    const response = await fetch(this.url(name, input), {
      method: route.method,
      headers,
      ...(input.body === undefined ? {} : { body: JSON.stringify(input.body) }),
    });
    const text = await response.text();
    const ms = performance.now() - started;
    if (!response.ok) throw errorOf(name, response.status, text);
    const schema = route.response;
    const value = schema === null ? null : schema.parse(text === "" ? null : JSON.parse(text));
    return {
      // The contract's schema for route N produced it.
      value: value as RouteResponse<Routes[N]>,
      ms,
      bytes: Number(response.headers.get("content-length") ?? Buffer.byteLength(text)),
      encoding: response.headers.get("content-encoding") ?? undefined,
    };
  }
}

export function errorOf(route: string, status: number, text: string): ApiCallError {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    parsed = undefined;
  }
  const body = ApiErrorSchema.safeParse(parsed);
  return body.success
    ? new ApiCallError(route, status, body.data.error.code, body.data.error.message)
    : new ApiCallError(route, status, undefined, text.slice(0, 300));
}
