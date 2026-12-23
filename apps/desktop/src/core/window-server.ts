import type { Logger, RequestMeta } from "@fdash-app/application";
import {
  API_VERSION,
  type DesktopClientMessage,
  DesktopClientMessageSchema,
  type DesktopCoreMessage,
} from "@fdash-app/contracts";
import {
  type CoreApi,
  type EventSession,
  type EventSource,
  JSON_ROUTE_NAMES,
  type JsonRouteName,
} from "@fdash-app/core-api";
import { domainError } from "@fdash-app/domain";
import type { ChannelPort } from "../shared/channel-port.ts";

export interface WindowServerContext {
  readonly api: CoreApi;
  readonly events: EventSource;
  /** Changes with every start of the core (G36). */
  readonly startId: string;
  readonly version: string;
  readonly logger: Logger;
}

/**
 * What the identity provider sees of a window's request: nothing. Only the desktop app's own
 * windows hold a channel (the main process hands the ports out), and the single-user identity
 * provider needs no header (v1, principle 12).
 */
const WINDOW_META: RequestMeta = { headers: {} };
const JSON_ROUTES = new Set<string>(JSON_ROUTE_NAMES);

/**
 * The core's end of one window's channel (ADR-0006): JSON routes by name through the core API
 * (validation, identity, idempotency, DTO mapping and response checks as over HTTP) and event
 * connections speaking the WebSocket protocol (`EventSession`), all as JSON text. The window
 * closing or reloading closes the port, which ends its event connections and releases their
 * mounts.
 */
export function serveWindow(port: ChannelPort, context: WindowServerContext, windowId: string): void {
  const sessions = new Map<string, EventSession>();
  const versions = { apiVersion: API_VERSION, build: context.version };
  const send = (message: DesktopCoreMessage) => port.post(JSON.stringify(message));

  const call = async (message: Extract<DesktopClientMessage, { type: "call" }>) => {
    if (!JSON_ROUTES.has(message.route)) {
      const error = context.api.errorBody(domainError("NOT_FOUND", `No route ${message.route}`));
      send({ type: "reply", id: message.id, outcome: { ok: false, error }, versions });
      return;
    }
    const outcome = await context.api.handle(message.route as JsonRouteName, message.request, WINDOW_META);
    send({ type: "reply", id: message.id, outcome, versions });
  };

  const openEvents = async (id: string) => {
    const identity = await context.api.identify(WINDOW_META);
    if (!identity.ok || sessions.has(id)) {
      send({ type: "events.closed", id, reason: "Not identified" });
      return;
    }
    const session = context.api.events.open(
      {
        identity: identity.value,
        clientId: `desktop-${windowId}-${id}`,
        events: context.events,
        build: context.version,
        startId: context.startId,
      },
      {
        send: (event) => send({ type: "events.message", id, text: JSON.stringify(event) }),
        close: (reason) => {
          sessions.get(id)?.dispose();
          sessions.delete(id);
          send({ type: "events.closed", id, reason });
        },
      },
    );
    sessions.set(id, session);
  };

  port.onMessage((data) => {
    const message = parseClientMessage(data);
    if (message === undefined) {
      context.logger.warn("Invalid message on a window channel", { windowId });
      return;
    }
    switch (message.type) {
      case "call":
        call(message).catch((error: unknown) =>
          context.logger.error("Window call failed", { route: message.route, error: String(error) }),
        );
        return;
      case "events.open":
        void openEvents(message.id);
        return;
      case "events.send":
        sessions.get(message.id)?.receive(parseJson(message.text));
        return;
      case "events.close":
        sessions.get(message.id)?.dispose();
        sessions.delete(message.id);
        return;
    }
  });
  port.onClose(() => {
    for (const session of sessions.values()) session.dispose();
    sessions.clear();
  });
}

function parseClientMessage(data: unknown): DesktopClientMessage | undefined {
  if (typeof data !== "string") return undefined;
  const parsed = DesktopClientMessageSchema.safeParse(parseJson(data));
  return parsed.success ? parsed.data : undefined;
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}
