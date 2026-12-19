import {
  API_PREFIX,
  API_VERSION_HEADER,
  ApiErrorSchema,
  BUILD_VERSION_HEADER,
  CSRF_HEADER,
  CSRF_HEADER_VALUE,
  type RouteContract,
  routes,
} from "@fdash/contracts";
import type { ClientResult, CoreClient, ServerVersions } from "@fdash/web-core";

export type FetchFunction = (input: string, init: RequestInit) => Promise<Response>;

/**
 * `CoreClient` over HTTP (and, from M1, a WebSocket). Validates every response against the same
 * contract the server uses; the browser never trusts an unvalidated body.
 */
export class HttpCoreClient implements CoreClient {
  readonly #baseUrl: string;
  readonly #fetch: FetchFunction;
  readonly #versionListeners: ((versions: ServerVersions) => void)[] = [];

  constructor(options: { readonly baseUrl?: string; readonly fetch?: FetchFunction } = {}) {
    this.#baseUrl = options.baseUrl ?? "";
    this.#fetch = options.fetch ?? ((input, init) => fetch(input, init));
  }

  onServerVersions(listener: (versions: ServerVersions) => void): void {
    this.#versionListeners.push(listener);
  }

  health() {
    return this.#call(routes.health);
  }

  me() {
    return this.#call(routes.me);
  }

  listRoots() {
    return this.#call(routes.listRoots);
  }

  async #call<C extends RouteContract & { response: NonNullable<RouteContract["response"]> }>(
    contract: C,
    body?: unknown,
  ): Promise<ClientResult<ReturnType<C["response"]["parse"]>>> {
    const headers: Record<string, string> = { accept: "application/json" };
    if (contract.mutating) headers[CSRF_HEADER] = CSRF_HEADER_VALUE;
    if (body !== undefined) headers["content-type"] = "application/json";
    let response: Response;
    try {
      response = await this.#fetch(`${this.#baseUrl}${API_PREFIX}${contract.path}`, {
        method: contract.method,
        headers,
        credentials: "same-origin",
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    } catch (error) {
      return { ok: false, error: { kind: "network", message: String(error) } };
    }
    const apiVersion = response.headers.get(API_VERSION_HEADER);
    const build = response.headers.get(BUILD_VERSION_HEADER);
    if (apiVersion !== null && build !== null) {
      for (const listener of this.#versionListeners) listener({ apiVersion, build });
    }
    let json: unknown;
    try {
      json = await response.json();
    } catch {
      return {
        ok: false,
        error: {
          kind: response.ok ? "protocol" : "network",
          message: `Unreadable response (HTTP ${response.status})`,
        },
      };
    }
    if (!response.ok) {
      const parsed = ApiErrorSchema.safeParse(json);
      return parsed.success
        ? {
            ok: false,
            error: { kind: "api", code: parsed.data.error.code, message: parsed.data.error.message },
          }
        : {
            ok: false,
            error: { kind: "network", message: `HTTP ${response.status} without an fdash error body` },
          };
    }
    const parsed = contract.response.safeParse(json);
    if (!parsed.success) {
      return {
        ok: false,
        error: { kind: "protocol", message: `Response of ${contract.path} does not match the contract` },
      };
    }
    return { ok: true, value: parsed.data as ReturnType<C["response"]["parse"]> };
  }
}
