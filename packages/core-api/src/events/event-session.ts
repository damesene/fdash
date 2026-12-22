import type { CoreEvent, Logger, RootResolver, Unsubscribe } from "@fdash-app/application";
import {
  API_VERSION,
  type VfsPathDto,
  WsClientMessageSchema,
  type WsServerMessage,
  WsServerMessageSchema,
} from "@fdash-app/contracts";
import type { UserIdentity, VfsPath } from "@fdash-app/domain";
import type { Core } from "../core/create-core.ts";
import { fromPathDto } from "../wire/path-dto.ts";
import { type OutgoingEvent, routeEvent } from "./event-routing.ts";

/** Where sessions get core events from: the in-process event bus in production. */
export interface EventSource {
  subscribe(listener: (event: CoreEvent) => void): Unsubscribe;
}

/** The transport side of one client connection. */
export interface EventSink {
  /** Sends one message, already checked against `WsServerMessageSchema`. */
  send(message: WsServerMessage): void;
  /** Ends the connection because the client broke the protocol. */
  close(reason: string): void;
}

export interface EventSessionOptions {
  readonly identity: UserIdentity;
  /** Identifies the connection as a holder of mounts (`mounts.inUse`); unique per transport. */
  readonly clientId: string;
  readonly events: EventSource;
  /** Build version, as in the `x-fdash-build` header. */
  readonly build: string;
  /** Changes with every start of the server (G36). */
  readonly startId: string;
}

/**
 * The event protocol of one client connection (brief 9, C4, ADR-0015), independent of its framing:
 * the client starts with `hello`; the session answers `welcome` and, when the client had state,
 * `resync` (there is no replay buffer in v1). Then core events follow, each only to the sessions
 * allowed to see it (`routeEvent`), numbered per session, so a client never sees a gap caused by
 * another user's events. Timers, keep-alive and back pressure stay with the transport.
 */
export class EventSession {
  readonly #options: EventSessionOptions;
  readonly #sink: EventSink;
  readonly #mounts: RootResolver;
  readonly #logger: Logger;
  #seq = 0;
  /** Root keys of the mounts this connection's tabs show. */
  #mountsInUse: ReadonlySet<string> = new Set();
  #unsubscribe: Unsubscribe | undefined;

  constructor(core: Core, options: EventSessionOptions, sink: EventSink) {
    this.#options = options;
    this.#sink = sink;
    this.#mounts = core.mounts;
    this.#logger = core.logger;
  }

  /** Whether the client has said `hello`; a transport closes a session that stays silent too long. */
  get started(): boolean {
    return this.#unsubscribe !== undefined;
  }

  /** A message from the client, parsed from JSON (`undefined` when it was not JSON). */
  receive(message: unknown): void {
    const parsed = WsClientMessageSchema.safeParse(message);
    if (!parsed.success) {
      this.#close("Invalid message");
      return;
    }
    if (parsed.data.type === "hello") {
      if (this.started) {
        this.#close("hello was already sent");
        return;
      }
      this.#welcome(parsed.data.lastSeq !== undefined);
      return;
    }
    if (!this.started) {
      this.#close("Expected hello");
      return;
    }
    if (parsed.data.type === "mounts.inUse") this.#useMounts(parsed.data.paths);
    // `watch` and `unwatch` take effect with file watching.
  }

  /** The connection ended: its mounts are released and its events stop. */
  dispose(): void {
    if (this.#mountsInUse.size > 0) this.#mounts.setClientMounts(this.#options.clientId, []);
    this.#mountsInUse = new Set();
    this.#unsubscribe?.();
  }

  #welcome(hadState: boolean): void {
    const { build, startId, identity, events } = this.#options;
    this.#send({
      type: "welcome",
      version: 1,
      payload: { apiVersion: API_VERSION, build, startId, resumed: false },
    });
    if (hadState) this.#send({ type: "resync", version: 1, payload: {} });
    this.#unsubscribe = events.subscribe((event) => {
      const outgoing = routeEvent(event, identity.id, this.#mountsInUse);
      if (outgoing === undefined) return;
      // Counted even if it then fails its contract and is dropped: the client sees the gap and
      // reloads its state, instead of silently missing an event.
      this.#seq += 1;
      this.#send(outgoing);
    });
  }

  /** Sends at the session's current `seq`; `welcome` and `resync` do not advance it. */
  #send(event: OutgoingEvent): void {
    const checked = WsServerMessageSchema.safeParse({ seq: this.#seq, ...event });
    if (!checked.success) {
      this.#logger.error("WebSocket event does not match its contract", {
        eventType: event.type,
        issues: checked.error.issues.map((issue) => issue.message),
      });
      return;
    }
    this.#sink.send(checked.data);
  }

  #close(reason: string): void {
    this.dispose();
    this.#sink.close(reason);
  }

  /** The paths the client's tabs show: their mounts stay open while this connection lasts. */
  #useMounts(dtos: readonly VfsPathDto[]): void {
    const paths: VfsPath[] = [];
    for (const dto of dtos) {
      const path = fromPathDto(dto);
      if (path.ok && path.value.mount !== undefined) paths.push(path.value);
    }
    this.#mountsInUse = new Set(paths.map((path) => path.rootKey));
    this.#mounts.setClientMounts(this.#options.clientId, paths);
  }
}

/** Opens event sessions on the wired core. */
export interface EventSessions {
  open(options: EventSessionOptions, sink: EventSink): EventSession;
}

export function createEventSessions(core: Core): EventSessions {
  return { open: (options, sink) => new EventSession(core, options, sink) };
}
