import type { RouteContract } from "@fdash-app/contracts";
import type { ServerVersions } from "@fdash-app/web-core";

/** One request of a route, before any transport framing. */
export interface RouteExchange {
  readonly contract: RouteContract;
  readonly params?: Readonly<Record<string, string>> | undefined;
  readonly query?: Readonly<Record<string, string | undefined>> | undefined;
  readonly body?: unknown;
  /** The revision the change is based on (ADR-0019; `If-Match` over HTTP). */
  readonly revision?: number | undefined;
  /** A raw request body (upload) instead of JSON. */
  readonly raw?: Blob | undefined;
  /** The idempotency key of a mutating request (ADR-0017). */
  readonly key: string | undefined;
  /** The page goes away now, and the request should go on without it. */
  readonly outlivesPage: boolean;
}

/** What a transport got back: nothing (the request may not have reached the core) or an answer. */
export type TransportReply =
  | { readonly reached: false; readonly message: string }
  | {
      readonly reached: true;
      /** Whether the core answered with a value (`false`: an error body, or garbage). */
      readonly ok: boolean;
      /** The HTTP status, or its nearest equivalent; only named in messages. */
      readonly status: number;
      /** The API and build version the core reported, when it did (C3). */
      readonly versions: ServerVersions | undefined;
      /** The answer's JSON value; rejects when it cannot be read. */
      readonly json: () => Promise<unknown>;
      /** The answer's JSON values as they come, of a route that has `items`; throws when the answer ends in between. */
      readonly items?: (() => AsyncIterable<unknown>) | undefined;
    };

/**
 * How a {@link RouteExchange} reaches the core: HTTP in the browser (`HttpRouteTransport`), the
 * desktop app's IPC channel (`PortRouteTransport`). Validation, retries and error mapping stay in
 * `RouteCaller`, the same for every transport.
 */
export interface RouteTransport {
  send(exchange: RouteExchange, signal: AbortSignal): Promise<TransportReply>;
}
