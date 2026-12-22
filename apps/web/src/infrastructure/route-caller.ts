import {
  API_PREFIX,
  API_VERSION_HEADER,
  ApiErrorSchema,
  BUILD_VERSION_HEADER,
  CSRF_HEADER,
  CSRF_HEADER_VALUE,
  encodeQuery,
  IDEMPOTENCY_KEY_HEADER,
  type RouteContract,
  revisionTag,
} from "@fdash-app/contracts";
import type { CallSignal, ClientResult, ServerVersions } from "@fdash-app/web-core";

export type FetchFunction = (input: string, init: RequestInit) => Promise<Response>;

export interface CallRequest {
  readonly params?: Readonly<Record<string, string>>;
  readonly query?: Readonly<Record<string, string | undefined>>;
  readonly body?: unknown;
  /** Sent as `If-Match` (ADR-0019). */
  readonly revision?: number;
  /** A raw request body (upload) instead of JSON. */
  readonly raw?: Blob;
  /** Gives up on the request (a closed dialog); it is then not sent again. */
  readonly signal?: CallSignal | undefined;
}

export interface RouteCallerOptions {
  readonly baseUrl: string;
  readonly fetch: FetchFunction;
  /** A fresh idempotency key (ADR-0017). */
  readonly newKey: () => string;
  /** Told the versions a response reports (API and build). */
  readonly onVersions: (versions: ServerVersions) => void;
}

/**
 * Calls one HTTP route by its contract: builds the URL and headers (CSRF, idempotency key,
 * `If-Match`), and validates the answer against the same contract the server uses; the browser
 * never trusts an unvalidated body.
 */
export class RouteCaller {
  readonly #options: RouteCallerOptions;

  constructor(options: RouteCallerOptions) {
    this.#options = options;
  }

  /**
   * One request. A mutating request carries an idempotency key and is sent once more with the same
   * key when it did not reach the core, so a lost request or response never runs twice (ADR-0017).
   * A request given up on through its signal ends at once and is not sent again.
   */
  async call<C extends RouteContract>(
    contract: C,
    request: CallRequest = {},
  ): Promise<ClientResult<ResponseOf<C>>> {
    const { signal } = request;
    if (signal?.aborted === true) return ABORTED;
    const controller = new AbortController();
    const abort = () => controller.abort();
    signal?.addEventListener("abort", abort);
    try {
      const key = contract.mutating ? this.#options.newKey() : undefined;
      const first = await this.#send(contract, request, key, controller.signal);
      if (controller.signal.aborted) return ABORTED;
      if (first.reached || key === undefined) return first.result;
      const second = await this.#send(contract, request, key, controller.signal);
      return controller.signal.aborted ? ABORTED : second.result;
    } finally {
      signal?.removeEventListener("abort", abort);
    }
  }

  async #send<C extends RouteContract>(
    contract: C,
    request: CallRequest,
    key: string | undefined,
    signal: AbortSignal,
  ): Promise<{ readonly reached: boolean; readonly result: ClientResult<ResponseOf<C>> }> {
    const reached = (result: ClientResult<ResponseOf<C>>) => ({ reached: true, result });
    const failed = (kind: "network" | "protocol", message: string) =>
      reached({ ok: false, error: { kind, message } });
    const body = request.body;
    const headers: Record<string, string> = { accept: "application/json" };
    if (contract.mutating) headers[CSRF_HEADER] = CSRF_HEADER_VALUE;
    if (key !== undefined) headers[IDEMPOTENCY_KEY_HEADER] = key;
    if (body !== undefined) headers["content-type"] = "application/json";
    if (request.raw !== undefined) headers["content-type"] = "application/octet-stream";
    if (request.revision !== undefined) headers["if-match"] = revisionTag(request.revision);
    let response: Response;
    try {
      const query = request.query === undefined ? "" : encodeQuery(request.query);
      const path = contract.path.replace(/:(\w+)/g, (_match, name: string) =>
        encodeURIComponent(request.params?.[name] ?? ""),
      );
      response = await this.#options.fetch(`${this.#options.baseUrl}${API_PREFIX}${path}${query}`, {
        method: contract.method,
        headers,
        credentials: "same-origin",
        signal,
        ...(request.raw === undefined
          ? body === undefined
            ? {}
            : { body: JSON.stringify(body) }
          : { body: request.raw }),
      });
    } catch (error) {
      return { reached: false, result: { ok: false, error: { kind: "network", message: String(error) } } };
    }
    const apiVersion = response.headers.get(API_VERSION_HEADER);
    const build = response.headers.get(BUILD_VERSION_HEADER);
    if (apiVersion !== null && build !== null) {
      this.#options.onVersions({ apiVersion, build });
    }
    if (response.ok && contract.response === null) {
      return reached({ ok: true, value: null as ResponseOf<C> });
    }
    let json: unknown;
    try {
      json = await response.json();
    } catch {
      return failed(response.ok ? "protocol" : "network", `Unreadable response (HTTP ${response.status})`);
    }
    if (!response.ok) {
      const parsed = ApiErrorSchema.safeParse(json);
      if (!parsed.success) return failed("network", `HTTP ${response.status} without an fdash error body`);
      const { code, message, details } = parsed.data.error;
      return reached({
        ok: false,
        error: { kind: "api", code, message, ...(details === undefined ? {} : { details }) },
      });
    }
    const parsed = contract.response?.safeParse(json);
    if (parsed?.success !== true) {
      return failed("protocol", `Response of ${contract.path} does not match the contract`);
    }
    return reached({ ok: true, value: parsed.data as ResponseOf<C> });
  }
}

/** The result of a request given up on by its caller (who ignores it). */
const ABORTED = { ok: false, error: { kind: "network", message: "Aborted by the caller" } } as const;

export type ResponseOf<C extends RouteContract> = C["response"] extends { parse: (value: unknown) => infer R }
  ? R
  : null;
