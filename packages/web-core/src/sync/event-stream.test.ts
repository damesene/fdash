import { describe, expect, it } from "vitest";
import { INITIAL_EVENT_SEQUENCE } from "./event-sequence.ts";
import { readFrame, reconnectDelayMs } from "./event-stream.ts";

const welcome = (seq: number, startId: string, resumed = false) => ({
  seq,
  type: "welcome",
  version: 1,
  payload: { apiVersion: "1.0.0", build: "b1", startId, resumed },
});
const settings = (seq: number) => ({ seq, type: "settings.changed", version: 1, payload: { revision: seq } });

function run(frames: unknown[]) {
  let sequence = INITIAL_EVENT_SEQUENCE;
  const signals: string[] = [];
  for (const frame of frames) {
    const outcome = readFrame(sequence, frame);
    sequence = outcome.sequence;
    if (outcome.protocolError === true) signals.push("protocolError");
    for (const signal of outcome.signals) {
      signals.push(signal.type === "event" ? `event ${signal.message.seq}` : signal.type);
    }
  }
  return { sequence, signals };
}

describe("event stream", () => {
  it("reloads state after every welcome that does not resume, then delivers events in order", () => {
    const first = readFrame(INITIAL_EVENT_SEQUENCE, welcome(0, "s1"));
    expect(first.versions).toEqual({ apiVersion: "1.0.0", build: "b1" });
    expect(run([welcome(0, "s1"), settings(1), settings(2), settings(2)]).signals).toEqual([
      "resync",
      "event 1",
      "event 2",
    ]);
  });

  it("reloads on a gap, on an explicit resync and after a server restart", () => {
    const { sequence, signals } = run([welcome(0, "s1"), settings(1), settings(3)]);
    expect(signals).toEqual(["resync", "event 1", "resync"]);
    expect(sequence).toEqual({ lastSeq: 3, startId: "s1" });
    expect(run([welcome(0, "s1"), { seq: 0, type: "resync", version: 1, payload: {} }]).signals).toEqual([
      "resync",
      "resync",
    ]);
    expect(run([welcome(0, "s1"), settings(1), welcome(5, "s2", true)]).signals).toEqual([
      "resync",
      "event 1",
      "resync",
    ]);
  });

  it("counts unknown event types, reloads on a newer payload version and rejects garbage (G34)", () => {
    expect(
      run([welcome(0, "s1"), { seq: 1, type: "something.new", version: 1, payload: {} }, settings(2)])
        .signals,
    ).toEqual(["resync", "event 2"]);
    expect(run([welcome(0, "s1"), { ...settings(1), version: 2 }, settings(2)]).signals).toEqual([
      "resync",
      "resync",
      "event 2",
    ]);
    expect(run([welcome(0, "s1"), "nonsense"]).signals).toEqual(["resync", "protocolError"]);
  });

  it("backs off up to 30 seconds with jitter", () => {
    expect(reconnectDelayMs(0, 1)).toBe(500);
    expect(reconnectDelayMs(0, 0)).toBe(250);
    expect(reconnectDelayMs(3, 1)).toBe(4000);
    expect(reconnectDelayMs(40, 1)).toBe(30_000);
  });
});
