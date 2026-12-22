import { readWsServerFrame } from "@fdash-app/contracts";
import type { CoreSignal } from "../ports/core-client.ts";
import { decideEvent, type EventSequence, onWelcome } from "./event-sequence.ts";
import type { ServerVersions } from "./version-check.ts";

export interface FrameOutcome {
  readonly sequence: EventSequence;
  /** What to tell listeners, in order. */
  readonly signals: readonly CoreSignal[];
  /** Versions from `welcome`, for the version check (ADR-0015). */
  readonly versions?: ServerVersions;
  /** The message was not a valid frame: close the connection and reconnect. */
  readonly protocolError?: true;
}

/**
 * Reads one server message of the event stream (pure; the WebSocket adapter feeds it). Every
 * `welcome` that does not resume asks for a reload of state, the first one too: events published
 * before the connection existed are not in the HTTP state the app loaded earlier.
 */
export function readFrame(sequence: EventSequence, data: unknown): FrameOutcome {
  const frame = readWsServerFrame(data);
  switch (frame.kind) {
    case "invalid":
      return { sequence, signals: [], protocolError: true };
    case "unknownVersion":
      return { sequence: { ...sequence, lastSeq: frame.seq }, signals: [{ type: "resync" }] };
    case "unknownType": {
      // A newer server's event: its `seq` counts, its content is ignored.
      const decided = decideEvent(sequence, frame.seq);
      return { sequence: decided.state, signals: decided.decision === "resync" ? [{ type: "resync" }] : [] };
    }
    case "event":
      break;
  }
  const { message } = frame;
  if (message.type === "welcome") {
    const { apiVersion, build, startId, resumed } = message.payload;
    const welcomed = onWelcome(sequence, { seq: message.seq, startId, resumed });
    const resync = welcomed.resync || !resumed;
    return {
      sequence: welcomed.state,
      signals: resync ? [{ type: "resync" }] : [],
      versions: { apiVersion, build },
    };
  }
  if (message.type === "resync") {
    return { sequence: { ...sequence, lastSeq: message.seq }, signals: [{ type: "resync" }] };
  }
  const decided = decideEvent(sequence, message.seq);
  const signals: CoreSignal[] =
    decided.decision === "process"
      ? [{ type: "event", message }]
      : decided.decision === "resync"
        ? [{ type: "resync" }]
        : [];
  return { sequence: decided.state, signals };
}

/** Wait before reconnect attempt `attempt` (0 first): doubling from 500 ms up to 30 s, with jitter. */
export function reconnectDelayMs(attempt: number, random: number): number {
  const base = Math.min(30_000, 500 * 2 ** Math.min(attempt, 10));
  return Math.round(base * (0.5 + random / 2));
}
