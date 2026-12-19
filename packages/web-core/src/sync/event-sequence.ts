/**
 * Client side of the event stream's resume protocol (C4, ADR-0015). Pure state: the WebSocket
 * adapter feeds it envelopes and asks it what to send in `hello` after a reconnect.
 *
 * - An event with `seq` at or below the last processed one is a duplicate (replay overlap): skip.
 * - The next `seq` is processed.
 * - A gap means events were lost: the client must resynchronise (reload state over HTTP) and then
 *   continue from that event.
 * - `welcome` sets the server's current `seq` when the connection did not resume; `resync` asks
 *   for a reload of state.
 */
export interface EventSequence {
  /** Last event processed; `undefined` before the first `welcome`. */
  readonly lastSeq: number | undefined;
}

export type EventDecision = "process" | "skip" | "resync";

export const INITIAL_EVENT_SEQUENCE: EventSequence = { lastSeq: undefined };

export function decideEvent(
  state: EventSequence,
  seq: number,
): { readonly decision: EventDecision; readonly state: EventSequence } {
  if (state.lastSeq === undefined || seq === state.lastSeq + 1) {
    return { decision: "process", state: { lastSeq: seq } };
  }
  if (seq <= state.lastSeq) {
    return { decision: "skip", state };
  }
  return { decision: "resync", state: { lastSeq: seq } };
}

/**
 * Applies `welcome`: a resumed connection keeps the client's position (the replay follows); a
 * fresh one starts at the server's `seq` and needs a reload of state when the client had state.
 */
export function onWelcome(
  state: EventSequence,
  serverSeq: number,
  resumed: boolean,
): { readonly resync: boolean; readonly state: EventSequence } {
  if (resumed && state.lastSeq !== undefined) {
    return { resync: false, state };
  }
  return { resync: state.lastSeq !== undefined, state: { lastSeq: serverSeq } };
}

/** The `lastSeq` to put into `hello`, if any. */
export function resumeFrom(state: EventSequence): number | undefined {
  return state.lastSeq;
}
