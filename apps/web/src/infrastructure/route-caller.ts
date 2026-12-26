import { ApiErrorSchema, type RouteContract, type RouteItem } from "@fdash-app/contracts";
import type { CallSignal, ClientResult, CoreClientError, ServerVersions } from "@fdash-app/web-core";
import type { RouteTransport, TransportReply } from "./route-transport.ts";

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
    return unlessAborted(request.signal, async (signal) => {
      const key = contract.mutating ? this.#options.newKey() : undefined;
      const first = await this.#send(contract, request, key, signal);
      if (first.reached || key === undefined || signal.aborted) return first.result;
      return (await this.#send(contract, request, key, signal)).result;
    });
  }

  /**
   * One request of a route that answers JSON values as they come (`items`): each is checked and given to `onItem`. The
   * result says whether the answer was read to its end; what the last item means is the caller's.
   */
  async read<C extends RouteContract>(
    contract: C,
    request: CallRequest,
    onItem: (item: RouteItem<C>) => void,
  ): Promise<ClientResult<null>> {
    return unlessAborted(request.signal, async (signal) => {
      const answer = await this.#answer(contract, request, undefined, signal);
      if (answer.failure !== undefined) return answer.failure;
      try {
        for await (const value of answer.reply.items?.() ?? []) {
          const item = contract.items?.safeParse(value);
          if (item?.success !== true)
            return failure("protocol", `An item of ${contract.path} does not match the contract`);
          onItem(item.data as RouteItem<C>);
        }
      } catch (error) {
        return failure(error instanceof SyntaxError ? "protocol" : "network", String(error));
      }
      return { ok: true, value: null };
    });
  }

  async #send<C extends RouteContract>(
    contract: C,
    request: CallRequest,
    key: string | undefined,
    signal: AbortSignal,
  ): Promise<{ readonly reached: boolean; readonly result: ClientResult<ResponseOf<C>> }> {
    const answer = await this.#answer(contract, request, key, signal);
    const reached = (result: ClientResult<ResponseOf<C>>) => ({ reached: true, result });
    if (answer.failure !== undefined) return { reached: answer.reached, result: answer.failure };
    if (contract.response === null) return reached({ ok: true, value: null as ResponseOf<C> });
    let json: unknown;
    try {
      json = await answer.reply.json();
    } catch {
      return reached(failure("protocol", `Unreadable response (HTTP ${answer.reply.status})`));
    }
    const parsed = contract.response.safeParse(json);
    return reached(
      parsed.success
        ? { ok: true, value: parsed.data as ResponseOf<C> }
        : failure("protocol", `Response of ${contract.path} does not match the contract`),
    );
  }

  /** The answer of the core when it is not a failure; its body is not read yet. */
  async #answer(
    contract: RouteContract,
    request: CallRequest,
    key: string | undefined,
    signal: AbortSignal,
  ): Promise<
    | { readonly failure?: undefined; readonly reply: Extract<TransportReply, { readonly reached: true }> }
    | { readonly failure: Failure; readonly reached: boolean }
  > {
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
    if (!reply.reached) return { reached: false, failure: failure("network", reply.message) };
    if (reply.versions !== undefined) this.#options.onVersions(reply.versions);
    if (reply.ok) return { reply };
    const failed = (message: string) => ({ reached: true, failure: failure("network", message) });
    let json: unknown;
    try {
      json = await reply.json();
    } catch {
      return failed(`Unreadable response (HTTP ${reply.status})`);
    }
    const parsed = ApiErrorSchema.safeParse(json);
    if (!parsed.success) return failed(`HTTP ${reply.status} without an fdash error body`);
    return { reached: true, failure: { ok: false, error: { kind: "api", ...parsed.data.error } } };
  }
}

type Failure = { readonly ok: false; readonly error: CoreClientError };

const failure = (kind: "network" | "protocol", message: string): Failure => ({
  ok: false,
  error: { kind, message },
});

/** What `run` answers, or that its caller gave up through `given`; `run` gets a signal of its own. */
async function unlessAborted<T>(
  given: CallSignal | undefined,
  run: (signal: AbortSignal) => Promise<ClientResult<T>>,
): Promise<ClientResult<T>> {
  if (given?.aborted === true) return ABORTED;
  const controller = new AbortController();
  const abort = () => controller.abort();
  given?.addEventListener("abort", abort);
  try {
    const result = await run(controller.signal);
    return controller.signal.aborted ? ABORTED : result;
  } finally {
    given?.removeEventListener("abort", abort);
  }
}

/** The result of a request given up on by its caller (who ignores it). */
const ABORTED = { ok: false, error: { kind: "network", message: "Aborted by the caller" } } as const;

export type ResponseOf<C extends RouteContract> = C["response"] extends { parse: (value: unknown) => infer R }
  ? R
  : null;
