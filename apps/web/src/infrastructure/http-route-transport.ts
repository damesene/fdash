import {
  API_PREFIX,
  API_VERSION_HEADER,
  BUILD_VERSION_HEADER,
  CSRF_HEADER,
  CSRF_HEADER_VALUE,
  DEVICE_KIND_HEADER,
  encodeQuery,
  IDEMPOTENCY_KEY_HEADER,
  revisionTag,
  type SettingsSet,
} from "@fdash-app/contracts";
import { jsonLines } from "./json-lines.ts";
import type { RouteExchange, RouteTransport, TransportReply } from "./route-transport.ts";

/** Letters of the body of a request that outlives its page; the limit is 64 KiB for all of them together. */
const KEPT_ALIVE = 20_000;

export type FetchFunction = (input: string, init: RequestInit) => Promise<Response>;

/**
 * Routes over HTTP: builds the URL and headers (CSRF, idempotency key, `If-Match`) from the
 * contract and reads the versions from the response headers.
 */
export class HttpRouteTransport implements RouteTransport {
  readonly #baseUrl: string;
  readonly #fetch: FetchFunction;
  readonly #device: () => SettingsSet | undefined;

  constructor(options: {
    readonly baseUrl: string;
    readonly fetch: FetchFunction;
    /** The set of settings that holds on this device now (ADR-0053). */
    readonly device?: (() => SettingsSet | undefined) | undefined;
  }) {
    this.#device = options.device ?? (() => undefined);
    this.#baseUrl = options.baseUrl;
    this.#fetch = options.fetch;
  }

  async send(exchange: RouteExchange, signal: AbortSignal): Promise<TransportReply> {
    const { contract, body } = exchange;
    const headers: Record<string, string> = { accept: "application/json" };
    const device = this.#device();
    if (device !== undefined) headers[DEVICE_KIND_HEADER] = device;
    if (contract.mutating) headers[CSRF_HEADER] = CSRF_HEADER_VALUE;
    if (exchange.key !== undefined) headers[IDEMPOTENCY_KEY_HEADER] = exchange.key;
    if (body !== undefined) headers["content-type"] = "application/json";
    if (exchange.raw !== undefined) headers["content-type"] = "application/octet-stream";
    if (exchange.revision !== undefined) headers["if-match"] = revisionTag(exchange.revision);
    const json = body === undefined ? undefined : JSON.stringify(body);
    // Browsers refuse a longer one, so that one has to arrive in time.
    const keepalive = exchange.outlivesPage && (json ?? "").length < KEPT_ALIVE;
    let response: Response;
    try {
      const query = exchange.query === undefined ? "" : encodeQuery(exchange.query);
      const path = contract.path.replace(/:(\w+)/g, (_match, name: string) =>
        encodeURIComponent(exchange.params?.[name] ?? ""),
      );
      response = await this.#fetch(`${this.#baseUrl}${API_PREFIX}${path}${query}`, {
        method: contract.method,
        headers,
        credentials: "same-origin",
        signal,
        ...(keepalive ? { keepalive } : {}),
        ...(exchange.raw !== undefined ? { body: exchange.raw } : json === undefined ? {} : { body: json }),
      });
    } catch (error) {
      return { reached: false, message: String(error) };
    }
    const { body: answer } = response;
    const apiVersion = response.headers.get(API_VERSION_HEADER);
    const build = response.headers.get(BUILD_VERSION_HEADER);
    return {
      reached: true,
      ok: response.ok,
      status: response.status,
      versions: apiVersion !== null && build !== null ? { apiVersion, build } : undefined,
      json: () => response.json() as Promise<unknown>,
      items: answer === null ? undefined : () => jsonLines(answer),
    };
  }
}
