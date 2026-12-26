import { ApiErrorSchema, type RouteContract } from "@fdash-app/contracts";
import type { CallSignal, ClientResult, ServerVersions } from "@fdash-app/web-core";
import type { RouteTransport } from "./route-transport.ts";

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
  /** The page goes away now (`CallOptions`). */
  readonly outlivesPage?: boolean | undefined;
}

export interface RouteCallerOptions {
  readonly transport: RouteTransport;
  /** A fresh idempotency key (ADR-0017). */
  readonly newKey: () => string;
  /** Told the versions a response reports (API and build). */
  readonly onVersions: (versions: ServerVersions) => void;
}

/**
 * Calls one route by its contract over a {@link RouteTransport} (HTTP in the browser, IPC in the
 * desktop app) and validates the answer against the same contract the core uses; the UI never
 * trusts an unvalidated body.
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
    const reply = await this.#options.transport.send(
      {
        contract,
        params: request.params,
        query: request.query,
        body: request.body,
        revision: request.revision,
        raw: request.raw,
        key,
        outlivesPage: request.outlivesPage === true,
      },
      signal,
    );
    if (!reply.reached) {
      return { reached: false, result: { ok: false, error: { kind: "network", message: reply.message } } };
    }
    if (reply.versions !== undefined) this.#options.onVersions(reply.versions);
    if (reply.ok && contract.response === null) {
      return reached({ ok: true, value: null as ResponseOf<C> });
    }
    let json: unknown;
    try {
      json = await reply.json();
    } catch {
      return failed(reply.ok ? "protocol" : "network", `Unreadable response (HTTP ${reply.status})`);
    }
    if (!reply.ok) {
      const parsed = ApiErrorSchema.safeParse(json);
      if (!parsed.success) return failed("network", `HTTP ${reply.status} without an fdash error body`);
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
