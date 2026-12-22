import websocket, { type WebSocket } from "@fastify/websocket";
import { API_PREFIX } from "@fdash-app/contracts";
import type { EventSession, EventSource } from "@fdash-app/core-api";
import { domainError, type UserIdentity } from "@fdash-app/domain";
import type { FastifyInstance } from "fastify";
import { type HttpContext, requestMeta, sendApiError, sendError } from "../http/register-route.ts";
import { checkOrigin } from "../http/request-guard.ts";

export type { EventSource } from "@fdash-app/core-api";

export interface EventSocketOptions {
  readonly events: EventSource;
  /** Build version, as in the `x-fdash-build` header. */
  readonly build: string;
  /** Changes with every start of the server (G36). */
  readonly startId: string;
  /** A connection that sends no `hello` within this time is closed. */
  readonly helloTimeoutMs?: number;
  /** Ping interval; a connection that misses a pong is closed. */
  readonly pingIntervalMs?: number;
}

/** WebSocket close codes (RFC 6455 and the IANA registry). */
const POLICY_VIOLATION = 1008;
const TRY_AGAIN_LATER = 1013;
/** A client this far behind is disconnected; it reconnects and reloads its state. */
const MAX_BUFFERED_BYTES = 1024 * 1024;
const MAX_CLIENT_MESSAGE_BYTES = 64 * 1024;

/**
 * `WS /api/v1/events` (brief 9, C4, ADR-0015): the WebSocket framing of the core API's event
 * protocol (`EventSession`: `hello`, `welcome`, `resync`, events per user with a per-connection
 * `seq`). This layer owns the Origin check, the upgrade, the hello timeout, keep-alive pings and
 * the limit on how far behind a client may fall.
 */
export async function registerEventSocket(
  app: FastifyInstance,
  context: HttpContext,
  options: EventSocketOptions,
): Promise<void> {
  await app.register(websocket, { options: { maxPayload: MAX_CLIENT_MESSAGE_BYTES } });
  app.route({
    method: "GET",
    url: `${API_PREFIX}/events`,
    // Browsers cannot add headers to an upgrade, so the Origin check is the CSRF guard here (brief 12).
    preValidation: async (request, reply) => {
      const rejected = checkOrigin(request, context.publicUrl);
      if (rejected !== undefined) return sendError(reply, rejected, context);
      const identity = await context.api.identify(requestMeta(request));
      if (!identity.ok) return sendApiError(reply, identity.error);
      identities.set(request.raw, identity.value);
      return undefined;
    },
    handler: (_request, reply) =>
      sendError(reply, domainError("VALIDATION_ERROR", "This endpoint needs a WebSocket upgrade"), context),
    wsHandler: (socket, request) => {
      const identity = identities.get(request.raw);
      identities.delete(request.raw);
      if (identity === undefined) {
        socket.close(POLICY_VIOLATION, "Not identified");
        return;
      }
      new EventConnection(socket, identity, context, options).start();
    },
  });
}

/** Numbers connections for their mount holder ids. */
let connections = 0;

function nextClientId(): string {
  connections += 1;
  return `ws-${connections}`;
}

/** Identities resolved before the upgrade, handed to the socket handler. */
const identities = new WeakMap<object, UserIdentity>();

class EventConnection {
  readonly #socket: WebSocket;
  readonly #session: EventSession;
  readonly #options: EventSocketOptions;
  #alive = true;
  #helloTimer: ReturnType<typeof setTimeout> | undefined;
  #pingTimer: ReturnType<typeof setInterval> | undefined;

  constructor(socket: WebSocket, identity: UserIdentity, context: HttpContext, options: EventSocketOptions) {
    this.#socket = socket;
    this.#options = options;
    this.#session = context.api.events.open(
      {
        identity,
        clientId: nextClientId(),
        events: options.events,
        build: options.build,
        startId: options.startId,
      },
      {
        send: (message) => this.#send(JSON.stringify(message)),
        close: (reason) => this.#close(POLICY_VIOLATION, reason),
      },
    );
  }

  start(): void {
    this.#helloTimer = setTimeout(() => {
      if (!this.#session.started) this.#close(POLICY_VIOLATION, "Expected hello");
    }, this.#options.helloTimeoutMs ?? 10_000);
    this.#pingTimer = setInterval(() => {
      if (!this.#alive) {
        this.#socket.terminate();
        return;
      }
      this.#alive = false;
      this.#socket.ping();
    }, this.#options.pingIntervalMs ?? 30_000);
    this.#socket.on("pong", () => {
      this.#alive = true;
    });
    this.#socket.on("message", (data, isBinary) => {
      this.#session.receive(isBinary ? undefined : parseJson(rawText(data)));
      if (this.#session.started) clearTimeout(this.#helloTimer);
    });
    this.#socket.on("close", () => this.#dispose());
    this.#socket.on("error", () => this.#dispose());
  }

  #send(text: string): void {
    if (this.#socket.readyState !== this.#socket.OPEN) return;
    if (this.#socket.bufferedAmount > MAX_BUFFERED_BYTES) {
      this.#close(TRY_AGAIN_LATER, "Too far behind");
      return;
    }
    this.#socket.send(text);
  }

  #close(code: number, reason: string): void {
    this.#dispose();
    this.#socket.close(code, reason);
  }

  #dispose(): void {
    this.#session.dispose();
    clearTimeout(this.#helloTimer);
    clearInterval(this.#pingTimer);
  }
}

/** The text of a frame, whichever buffer form `ws` delivers it in. */
function rawText(data: Buffer | ArrayBuffer | Buffer[]): string {
  if (Array.isArray(data)) return Buffer.concat(data).toString("utf8");
  return (Buffer.isBuffer(data) ? data : Buffer.from(data)).toString("utf8");
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}
