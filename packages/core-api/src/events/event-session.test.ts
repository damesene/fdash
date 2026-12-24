import type { CoreEvent } from "@fdash-app/application";
import { API_VERSION, type WsServerMessage } from "@fdash-app/contracts";
import { type JobId, OWNER_IDENTITY, type UserId } from "@fdash-app/domain";
import { describe, expect, it } from "vitest";
import { buildApi } from "../test-support/api-fixture.ts";

/** An event bus the test publishes to by hand. */
function eventBus() {
  const listeners = new Set<(event: CoreEvent) => void>();
  return {
    subscribe(listener: (event: CoreEvent) => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    publish: (event: CoreEvent) => {
      for (const listener of listeners) listener(event);
    },
    get size() {
      return listeners.size;
    },
  };
}

async function openSession() {
  const { api } = await buildApi();
  const events = eventBus();
  const sent: WsServerMessage[] = [];
  const closed: string[] = [];
  const session = api.events.open(
    { identity: OWNER_IDENTITY, clientId: "client-1", events, build: "b1", startId: "s1" },
    { send: (message) => sent.push(message), close: (reason) => closed.push(reason) },
  );
  return { session, events, sent, closed };
}

const HELLO = { type: "hello", apiVersion: API_VERSION } as const;

const removed = (ownerId: string): CoreEvent => ({
  type: "job.removed",
  jobId: "job-1" as JobId,
  ownerId: ownerId as UserId,
});

describe("event session", () => {
  it("answers hello with welcome, and resync for a client that had state", async () => {
    const { session, sent } = await openSession();
    expect(session.started).toBe(false);
    session.receive({ ...HELLO, lastSeq: 4 });
    expect(session.started).toBe(true);
    expect(sent).toEqual([
      {
        seq: 0,
        type: "welcome",
        version: 1,
        payload: { apiVersion: API_VERSION, build: "b1", startId: "s1", resumed: false },
      },
      { seq: 0, type: "resync", version: 1, payload: {} },
    ]);
  });

  it("numbers the events its user may see and skips the others", async () => {
    const { session, events, sent } = await openSession();
    session.receive(HELLO);
    events.publish(removed(OWNER_IDENTITY.id));
    events.publish(removed("other"));
    events.publish(removed(OWNER_IDENTITY.id));
    expect(sent.slice(1).map((message) => [message.type, message.seq])).toEqual([
      ["job.removed", 1],
      ["job.removed", 2],
    ]);
  });

  it("closes on a message before hello, a second hello or an invalid message", async () => {
    for (const messages of [[{ type: "mounts.inUse", paths: [] }], [HELLO, HELLO], [42]]) {
      const { session, closed, events } = await openSession();
      for (const message of messages) session.receive(message);
      expect(closed).toHaveLength(1);
      expect(events.size).toBe(0);
    }
  });

  it("stops its events when disposed", async () => {
    const { session, events, sent } = await openSession();
    session.receive(HELLO);
    session.dispose();
    events.publish(removed(OWNER_IDENTITY.id));
    expect(sent).toHaveLength(1);
    expect(events.size).toBe(0);
  });
});
