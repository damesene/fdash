import { API_PREFIX, API_VERSION, revisionTag } from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import { TEST_VERSION, useTestedCore } from "../harness/core.ts";
import { EventClient } from "../harness/events.ts";
import { runCommand } from "../harness/plugins.ts";
import { change, inMedia, jobIn, makePlan, rawRequest, refusal, submit } from "../harness/requests.ts";

const HELLO = { type: "hello", apiVersion: API_VERSION };

describe("the event stream", () => {
  const core = useTestedCore();

  it("welcomes a client that says hello", async () => {
    const client = await EventClient.connect(core());
    client.send(HELLO);
    const { payload } = await client.next("welcome");
    expect(payload).toMatchObject({ apiVersion: API_VERSION, build: TEST_VERSION, resumed: false });
    client.close();
  });

  it("tells a client that comes back to load its state again", async () => {
    const client = await EventClient.connect(core());
    client.send({ ...HELLO, lastSeq: 7, startId: "another-start" });
    await client.next("resync");
    expect(client.messages.map((message) => message.type)).toEqual(["welcome", "resync"]);
    client.close();
  });

  it("numbers the events of a job from its start to its end", async () => {
    const client = await EventClient.welcomed(core());
    const plan = await makePlan(core(), "mkdir", { parent: inMedia(), name: "seen" });
    const { id } = await submit(core(), plan.id);
    await client.next("job.updated", ({ payload: { job } }) => job.id === id && job.status === "succeeded");
    const statuses = client.messages.flatMap((message) =>
      message.type === "job.updated" ? [message.payload.job.status] : [],
    );
    expect(statuses).toEqual(["queued", "running", "succeeded"]);
    const numbers = client.messages.map((message) => message.seq);
    const [first = 0] = numbers;
    expect(numbers).toEqual(numbers.map((_, index) => first + index));
    await change(core(), "DELETE", `/jobs/${id}`);
    await client.next("job.removed", ({ payload }) => payload.id === id);
    client.close();
  });

  it("tells every client that the user's data changed", async () => {
    const clients = [await EventClient.welcomed(core()), await EventClient.welcomed(core())];
    const ifMatch = { "if-match": revisionTag(0) };
    expect((await change(core(), "PUT", "/me/data/bookmarks", { value: [] }, ifMatch)).status).toBe(200);
    for (const client of clients) {
      const { payload } = await client.next("userData.changed");
      expect(payload).toEqual({ key: "bookmarks", revision: 1 });
      client.close();
    }
  });

  it("takes every message of a client without an answer", async () => {
    const client = await EventClient.welcomed(core());
    client.send({ type: "mounts.inUse", paths: [inMedia()] });
    const plan = await makePlan(core(), "mkdir", { parent: inMedia(), name: "in-use" });
    const { id } = await submit(core(), plan.id);
    await client.next("job.updated", ({ payload: { job } }) => job.id === id && job.status === "succeeded");
    client.close();
  });

  it("closes a connection that does not begin with a hello", async () => {
    const messages = ["no json", "{}", JSON.stringify({ type: "mounts.inUse", paths: [] })];
    for (const message of messages) {
      const client = await EventClient.connect(core());
      client.sendText(message);
      expect(await client.closed(), message).toBe(1008);
    }
  });

  it("closes a connection whose message is too large", async () => {
    const client = await EventClient.welcomed(core());
    client.sendText("x".repeat(64 * 1024 + 1));
    // 1006: the connection ended before the code arrived, as the rest of the message was still coming.
    expect([1009, 1006]).toContain(await client.closed());
  });

  it("is only for this origin, and only for WebSocket", async () => {
    await refusal(await core().request("/events"), 400, "VALIDATION_ERROR");
    const upgrade = {
      connection: "Upgrade",
      upgrade: "websocket",
      "sec-websocket-version": "13",
      "sec-websocket-key": "dGhlIHNhbXBsZSBub25jZQ==",
      origin: "https://evil.example",
    };
    const answer = await rawRequest(core(), "GET", `${API_PREFIX}/events`, upgrade);
    expect(answer.status).toBe(403);
  });
});

describe("the event stream of a job that takes long", () => {
  const core = useTestedCore({ plugins: true });

  it("tells how far it is", async () => {
    const client = await EventClient.welcomed(core());
    const { job } = await runCommand(core(), "task", "tasks.start-tell-and-hang");
    // The task says it once and then hangs, with the numbers of its processes as the totals.
    const { payload } = await client.next("job.progress", ({ payload: { id } }) => id === job.id);
    expect(payload.progress).toMatchObject({ itemsDone: 0, itemsTotal: expect.any(Number) as number });
    expect((await change(core(), "POST", `/jobs/${job.id}/cancel`)).status).toBe(200);
    await jobIn(core(), job.id, "cancelled");
    client.close();
  });
});
