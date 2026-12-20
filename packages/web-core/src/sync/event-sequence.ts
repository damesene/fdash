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
  /** The server start `lastSeq` belongs to (G36); `seq` restarts with every start. */
  readonly startId?: string;
}

export type EventDecision = "process" | "skip" | "resync";

export const INITIAL_EVENT_SEQUENCE: EventSequence = { lastSeq: undefined };

const at = (state: EventSequence, lastSeq: number): EventSequence =>
  state.startId === undefined ? { lastSeq } : { lastSeq, startId: state.startId };

export function decideEvent(
  state: EventSequence,
  seq: number,
): { readonly decision: EventDecision; readonly state: EventSequence } {
  if (state.lastSeq === undefined || seq === state.lastSeq + 1) {
    return { decision: "process", state: at(state, seq) };
  }
  if (seq <= state.lastSeq) {
    return { decision: "skip", state };
  }
  return { decision: "resync", state: at(state, seq) };
}

/**
 * Applies `welcome`: a resumed connection of the same server start keeps the client's position
 * (the replay follows); otherwise the client starts at the server's `seq` and reloads its state if
 * it had any, also when the server restarted (another `startId`, G36).
 */
export function onWelcome(
  state: EventSequence,
  welcome: { readonly seq: number; readonly startId: string; readonly resumed: boolean },
): { readonly resync: boolean; readonly state: EventSequence } {
  if (welcome.resumed && state.lastSeq !== undefined && state.startId === welcome.startId) {
    return { resync: false, state };
  }
  return { resync: state.lastSeq !== undefined, state: { lastSeq: welcome.seq, startId: welcome.startId } };
}

/** What to put into `hello` after a reconnect: the last event processed and its server start. */
export function resumeFrom(state: EventSequence): { readonly lastSeq?: number; readonly startId?: string } {
  return {
    ...(state.lastSeq === undefined ? {} : { lastSeq: state.lastSeq }),
    ...(state.startId === undefined ? {} : { startId: state.startId }),
  };
}
