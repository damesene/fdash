import websocket, { type WebSocket } from "@fastify/websocket";
import type { CoreEvent, Unsubscribe } from "@fdash/application";
import { API_PREFIX, API_VERSION, WsClientMessageSchema, WsServerMessageSchema } from "@fdash/contracts";
import { fromPathDto } from "@fdash/core-api/wire";
import { domainError, type UserIdentity, type VfsPath } from "@fdash/domain";
import type { FastifyInstance } from "fastify";
import { type HttpContext, headerLists, sendError } from "../http/register-route.ts";
import { checkOrigin } from "../http/request-guard.ts";
import { type OutgoingEvent, routeEvent } from "./event-routing.ts";

/** Where the socket gets core events from: the in-process bus in production. */
export interface EventSource {
  subscribe(listener: (event: CoreEvent) => void): Unsubscribe;
}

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
 * `WS /api/v1/events` (brief 9, C4, ADR-0015). The client starts with `hello`; the server answers
 * `welcome` and, when the client had state, `resync`: there is no replay buffer in v1. Then core
 * events follow, each only to the connections allowed to see it (`routeEvent`), numbered per
 * connection, so a client never sees a gap caused by another user's events.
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
      const identity = await context.core.identity.identify({
        headers: headerLists(request.headers),
        remoteAddress: request.ip,
      });
      if (!identity.ok) return sendError(reply, identity.error, context);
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
  readonly #identity: UserIdentity;
  readonly #context: HttpContext;
  readonly #options: EventSocketOptions;
  #seq = 0;
  /** Identifies this connection as a mount holder (`mounts.inUse`). */
  readonly #clientId = nextClientId();
  /** Root keys of the mounts this connection's tabs show. */
  #mountsInUse: ReadonlySet<string> = new Set();
  #unsubscribe: Unsubscribe | undefined;
  #alive = true;
  #helloTimer: ReturnType<typeof setTimeout> | undefined;
  #pingTimer: ReturnType<typeof setInterval> | undefined;

  constructor(socket: WebSocket, identity: UserIdentity, context: HttpContext, options: EventSocketOptions) {
    this.#socket = socket;
    this.#identity = identity;
    this.#context = context;
    this.#options = options;
  }

  start(): void {
    this.#helloTimer = setTimeout(
      () => this.#close(POLICY_VIOLATION, "Expected hello"),
      this.#options.helloTimeoutMs ?? 10_000,
    );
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
      const message = isBinary ? undefined : parseJson(rawText(data));
      const parsed = WsClientMessageSchema.safeParse(message);
      if (!parsed.success) {
        this.#close(POLICY_VIOLATION, "Invalid message");
        return;
      }
      if (parsed.data.type === "hello") {
        if (this.#unsubscribe !== undefined) {
          this.#close(POLICY_VIOLATION, "hello was already sent");
          return;
        }
        clearTimeout(this.#helloTimer);
        this.#welcome(parsed.data.lastSeq !== undefined);
        return;
      }
      if (this.#unsubscribe === undefined) {
        this.#close(POLICY_VIOLATION, "Expected hello");
        return;
      }
      if (parsed.data.type === "mounts.inUse") this.#useMounts(parsed.data.paths);
      // `watch` and `unwatch` take effect with file watching.
    });
    this.#socket.on("close", () => this.#dispose());
    this.#socket.on("error", () => this.#dispose());
  }

  #welcome(hadState: boolean): void {
    const { build, startId } = this.#options;
    this.#send({
      type: "welcome",
      version: 1,
      payload: { apiVersion: API_VERSION, build, startId, resumed: false },
    });
    if (hadState) this.#send({ type: "resync", version: 1, payload: {} });
    this.#unsubscribe = this.#options.events.subscribe((event) => {
      const outgoing = routeEvent(event, this.#identity.id, this.#mountsInUse);
      if (outgoing === undefined) return;
      // Counted even if it then fails its contract and is dropped: the client sees the gap and
      // reloads its state, instead of silently missing an event.
      this.#seq += 1;
      this.#send(outgoing);
    });
  }

  /** Sends at the connection's current `seq`; `welcome` and `resync` do not advance it. */
  #send(event: OutgoingEvent): void {
    if (this.#socket.readyState !== this.#socket.OPEN) return;
    if (this.#socket.bufferedAmount > MAX_BUFFERED_BYTES) {
      this.#close(TRY_AGAIN_LATER, "Too far behind");
      return;
    }
    const checked = WsServerMessageSchema.safeParse({ seq: this.#seq, ...event });
    if (!checked.success) {
      this.#context.core.logger.error("WebSocket event does not match its contract", {
        eventType: event.type,
        issues: checked.error.issues.map((issue) => issue.message),
      });
      return;
    }
    this.#socket.send(JSON.stringify(checked.data));
  }

  #close(code: number, reason: string): void {
    this.#dispose();
    this.#socket.close(code, reason);
  }

  /** The paths the client's tabs show: their mounts stay open while this connection lasts. */
  #useMounts(dtos: readonly Parameters<typeof fromPathDto>[0][]): void {
    const paths: VfsPath[] = [];
    for (const dto of dtos) {
      const path = fromPathDto(dto);
      if (path.ok && path.value.mount !== undefined) paths.push(path.value);
    }
    this.#mountsInUse = new Set(paths.map((path) => path.rootKey));
    this.#context.core.mounts.setClientMounts(this.#clientId, paths);
  }

  #dispose(): void {
    if (this.#mountsInUse.size > 0) this.#context.core.mounts.setClientMounts(this.#clientId, []);
    this.#mountsInUse = new Set();
    this.#unsubscribe?.();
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
