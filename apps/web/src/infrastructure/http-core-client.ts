import {
  API_PREFIX,
  API_VERSION_HEADER,
  ApiErrorSchema,
  BUILD_VERSION_HEADER,
  CSRF_HEADER,
  CSRF_HEADER_VALUE,
  encodeQuery,
  formatSegmentText,
  IDEMPOTENCY_KEY_HEADER,
  type JobAnswerDto,
  type JobStatusDto,
  type RouteBody,
  type RouteContract,
  revisionTag,
  routes,
} from "@fdash/contracts";
import type { ClientResult, CoreClient, CoreSignal, ServerVersions, UploadFile } from "@fdash/web-core";

export type FetchFunction = (input: string, init: RequestInit) => Promise<Response>;

/** Where live events come from; `BrowserEventStream` in the browser. */
export interface EventStream {
  subscribe(listener: (signal: CoreSignal) => void): () => void;
  onVersions(listener: (versions: ServerVersions) => void): void;
}

export interface HttpCoreClientOptions {
  readonly baseUrl?: string;
  readonly fetch?: FetchFunction;
  readonly events?: EventStream;
  /** A fresh idempotency key (ADR-0017); `crypto.randomUUID` by default. */
  readonly newKey?: () => string;
}

interface CallRequest {
  readonly params?: Readonly<Record<string, string>>;
  readonly query?: Readonly<Record<string, string | undefined>>;
  readonly body?: unknown;
  /** Sent as `If-Match` (ADR-0019). */
  readonly revision?: number;
  /** A raw request body (upload) instead of JSON. */
  readonly raw?: Blob;
}

/**
 * `CoreClient` over HTTP (and, from M1, a WebSocket). Validates every response against the same
 * contract the server uses; the browser never trusts an unvalidated body.
 */
export class HttpCoreClient implements CoreClient {
  readonly #baseUrl: string;
  readonly #fetch: FetchFunction;
  readonly #versionListeners: ((versions: ServerVersions) => void)[] = [];
  readonly #events: EventStream | undefined;
  readonly #newKey: () => string;

  constructor(options: HttpCoreClientOptions = {}) {
    this.#baseUrl = options.baseUrl ?? "";
    this.#fetch = options.fetch ?? ((input, init) => fetch(input, init));
    this.#events = options.events;
    this.#newKey = options.newKey ?? (() => crypto.randomUUID());
    this.#events?.onVersions((versions) => {
      for (const listener of this.#versionListeners) listener(versions);
    });
  }

  onServerVersions(listener: (versions: ServerVersions) => void): void {
    this.#versionListeners.push(listener);
  }

  subscribe(listener: (signal: CoreSignal) => void): () => void {
    return this.#events?.subscribe(listener) ?? (() => undefined);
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

  getRoot(path: string) {
    return this.#call(routes.getRoot, { query: { path } });
  }

  listDirectory(path: string, options: { readonly showHidden?: boolean; readonly cursor?: string } = {}) {
    return this.#call(routes.listDirectory, {
      query: {
        path,
        hidden: options.showHidden === true ? "true" : undefined,
        cursor: options.cursor,
      },
    });
  }

  stat(path: string) {
    return this.#call(routes.stat, { query: { path } });
  }

  getSettings() {
    return this.#call(routes.getSettings);
  }

  updateSettings(patch: RouteBody<typeof routes.updateSettings>, baseRevision: number) {
    return this.#call(routes.updateSettings, { body: patch, revision: baseRevision });
  }

  contentUrl(path: string, disposition: "inline" | "attachment"): string {
    return `${this.#baseUrl}${API_PREFIX}${routes.content.path}${encodeQuery({ path, disposition })}`;
  }

  transferPlan(request: RouteBody<typeof routes.transferPlan>) {
    return this.#call(routes.transferPlan, { body: request });
  }

  mkdirPlan(request: RouteBody<typeof routes.mkdirPlan>) {
    return this.#call(routes.mkdirPlan, { body: request });
  }

  renamePlan(request: RouteBody<typeof routes.renamePlan>) {
    return this.#call(routes.renamePlan, { body: request });
  }

  deletePlan(request: RouteBody<typeof routes.deletePlan>) {
    return this.#call(routes.deletePlan, { body: request });
  }

  discardPlan(id: string) {
    return this.#call(routes.discardPlan, { params: { id } });
  }

  submitJob(request: RouteBody<typeof routes.submitJob>) {
    return this.#call(routes.submitJob, { body: request });
  }

  listJobs(statuses?: readonly JobStatusDto[]) {
    return this.#call(routes.listJobs, { query: { status: statuses?.join(",") } });
  }

  getJob(id: string) {
    return this.#call(routes.getJob, { params: { id } });
  }

  cancelJob(id: string) {
    return this.#call(routes.cancelJob, { params: { id } });
  }

  answerJob(id: string, answer: JobAnswerDto) {
    return this.#call(routes.answerJob, { params: { id }, body: answer });
  }

  resumeJob(id: string) {
    return this.#call(routes.resumeJob, { params: { id } });
  }

  discardJob(id: string) {
    return this.#call(routes.discardJob, { params: { id } });
  }

  async upload(dir: string, file: UploadFile, conflict: "fail" | "overwrite" | "rename") {
    if (!(file instanceof Blob)) {
      return { ok: false as const, error: { kind: "protocol" as const, message: "Not a browser file" } };
    }
    return this.#call(routes.upload, {
      query: { dir, name: formatSegmentText(file.name), conflict },
      raw: file,
    });
  }

  /**
   * One request. A mutating request carries an idempotency key and is sent once more with the same
   * key when it did not reach the core, so a lost request or response never runs twice (ADR-0017).
   */
  async #call<C extends RouteContract>(
    contract: C,
    request: CallRequest = {},
  ): Promise<ClientResult<ResponseOf<C>>> {
    const key = contract.mutating ? this.#newKey() : undefined;
    const first = await this.#send(contract, request, key);
    if (first.reached || key === undefined) return first.result;
    return (await this.#send(contract, request, key)).result;
  }

  async #send<C extends RouteContract>(
    contract: C,
    request: CallRequest,
    key: string | undefined,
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
      response = await this.#fetch(`${this.#baseUrl}${API_PREFIX}${path}${query}`, {
        method: contract.method,
        headers,
        credentials: "same-origin",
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
      for (const listener of this.#versionListeners) listener({ apiVersion, build });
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

type ResponseOf<C extends RouteContract> = C["response"] extends { parse: (value: unknown) => infer R }
  ? R
  : null;
