import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { decideEvent, INITIAL_EVENT_SEQUENCE, onWelcome, resumeFrom } from "./event-sequence.ts";
import { checkServerVersions } from "./version-check.ts";

describe("checkServerVersions", () => {
  const client = { apiVersion: "1.2.0", build: "b1" };

  it("reloads at once on a different API major version", () => {
    expect(checkServerVersions(client, { apiVersion: "2.0.0", build: "b2" })).toBe("reloadRequired");
  });

  it("suggests a reload on a new build with a compatible API", () => {
    expect(checkServerVersions(client, { apiVersion: "1.3.1", build: "b2" })).toBe("reloadSuggested");
  });

  it("does nothing when both match", () => {
    expect(checkServerVersions(client, { apiVersion: "1.2.0", build: "b1" })).toBe("current");
  });
});

describe("event sequence", () => {
  it("processes the next event, skips replayed ones and resyncs on a gap", () => {
    let state = onWelcome(INITIAL_EVENT_SEQUENCE, { seq: 10, startId: "s1", resumed: false }).state;
    const steps = [11, 12, 12, 11, 15].map((seq) => {
      const result = decideEvent(state, seq);
      state = result.state;
      return result.decision;
    });
    expect(steps).toEqual(["process", "process", "skip", "skip", "resync"]);
    expect(resumeFrom(state)).toEqual({ lastSeq: 15, startId: "s1" });
    expect(resumeFrom(INITIAL_EVENT_SEQUENCE)).toEqual({});
  });

  it("keeps the position on a resumed connection and resyncs on a fresh one or a new start (G36)", () => {
    const seen = { lastSeq: 20, startId: "s1" };
    expect(onWelcome(seen, { seq: 25, startId: "s1", resumed: true })).toEqual({
      resync: false,
      state: seen,
    });
    expect(onWelcome(seen, { seq: 25, startId: "s2", resumed: true })).toEqual({
      resync: true,
      state: { lastSeq: 25, startId: "s2" },
    });
    expect(onWelcome(seen, { seq: 3, startId: "s1", resumed: false })).toEqual({
      resync: true,
      state: { lastSeq: 3, startId: "s1" },
    });
    expect(onWelcome(INITIAL_EVENT_SEQUENCE, { seq: 3, startId: "s1", resumed: false })).toEqual({
      resync: false,
      state: { lastSeq: 3, startId: "s1" },
    });
  });

  it("never processes an event twice or out of order (property)", async () => {
    await fc.assert(
      fc.property(fc.array(fc.integer({ min: 0, max: 30 }), { maxLength: 60 }), (seqs) => {
        let state = INITIAL_EVENT_SEQUENCE;
        const processed: number[] = [];
        for (const seq of seqs) {
          const result = decideEvent(state, seq);
          if (result.decision === "process") processed.push(seq);
          state = result.state;
        }
        for (let index = 1; index < processed.length; index += 1) {
          expect(processed[index]).toBeGreaterThan(processed[index - 1] ?? -1);
        }
      }),
    );
  });
});
