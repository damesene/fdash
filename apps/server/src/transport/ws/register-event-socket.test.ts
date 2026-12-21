import { randomBytes } from "node:crypto";
import { connect } from "node:net";
import type { WebSocket } from "@fastify/websocket";
import { AllowAllAccessPolicy, SingleUserIdentityProvider, SystemClock } from "@fdash/adapters-node";
import type { CoreEvent } from "@fdash/application";
import {
  InMemoryBookmarkRepository,
  InMemoryRootRegistry,
  InMemoryTabSetRepository,
  InMemoryUserDataStore,
  InMemoryUserSettingsRepository,
  RecordingLogger,
} from "@fdash/application/testing";
import { API_VERSION, WsServerMessageSchema } from "@fdash/contracts";
import {
  createPlanJob,
  type JobId,
  type Plan,
  type PlanId,
  type UserId,
  unwrap,
  VfsPath,
} from "@fdash/domain";
import type { FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createCore } from "../../core/bootstrap.ts";
import { jobTestDeps } from "../../test-support/job-test-deps.ts";
import { createHttpServer } from "../http/create-http-server.ts";
import type { EventSource } from "./register-event-socket.ts";

class TestEventSource implements EventSource {
  readonly listeners = new Set<(event: CoreEvent) => void>();

  subscribe(listener: (event: CoreEvent) => void) {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  publish(event: CoreEvent): void {
    for (const listener of this.listeners) listener(event);
  }
}

/** Collects a socket's messages and its close, so tests can wait for the next one. */
function inbox(socket: WebSocket) {
  const received: unknown[] = [];
  const waiting: ((message: unknown) => void)[] = [];
  socket.on("message", (data: Buffer) => {
    const message: unknown = JSON.parse(data.toString());
    const waiter = waiting.shift();
    if (waiter === undefined) received.push(message);
    else waiter(message);
  });
  const closed = new Promise<number>((resolve) => socket.on("close", (code: number) => resolve(code)));
  return {
    closed,
    next: () =>
      new Promise<unknown>((resolve) => {
        const queued = received.shift();
        if (queued === undefined) waiting.push(resolve);
        else resolve(queued);
      }),
    pending: () => received.length,
  };
}

const OWNER = "owner" as UserId;

/** Polls `condition` every 10 ms; fails after 5 s. */
async function until(condition: () => boolean): Promise<void> {
  const deadline = Date.now() + 5_000;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error("Condition not reached in time");
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

/** An unmasked server close frame with a short reason, as it appears on the wire. */
function closeFrame(code: number, reason: string): Buffer {
  const payload = Buffer.concat([Buffer.from([code >> 8, code & 0xff]), Buffer.from(reason)]);
  return Buffer.concat([Buffer.from([0x88, payload.length]), payload]);
}

/**
 * A WebSocket client on a plain TCP socket, so a test can stop reading (a browser tab that hangs)
 * and see the raw frames the server sends.
 */
async function rawClient(port: number) {
  const socket = connect({ host: "127.0.0.1", port });
  const chunks: Buffer[] = [];
  await new Promise<void>((resolve, reject) => {
    socket.once("error", reject);
    socket.once("connect", () => {
      socket.write(
        [
          "GET /api/v1/events HTTP/1.1",
          `Host: 127.0.0.1:${port}`,
          "Upgrade: websocket",
          "Connection: Upgrade",
          `Sec-WebSocket-Key: ${randomBytes(16).toString("base64")}`,
          "Sec-WebSocket-Version: 13",
          "Origin: https://files.example",
          "",
          "",
        ].join("\r\n"),
      );
    });
    socket.on("data", (chunk: Buffer) => {
      chunks.push(chunk);
      if (Buffer.concat(chunks).includes("\r\n\r\n")) resolve();
    });
  });
  return {
    socket,
    received: () => Buffer.concat(chunks),
    /** A masked text frame (clients must mask), for payloads under 126 bytes. */
    sendText: (text: string) => {
      const payload = Buffer.from(text);
      const mask = randomBytes(4);
      const masked = payload.map((byte, index) => byte ^ (mask[index % 4] ?? 0));
      socket.write(Buffer.concat([Buffer.from([0x81, 0x80 | payload.length]), mask, masked]));
    },
  };
}

function job(id: string, ownerId: UserId) {
  const plan: Plan = {
    id: id as PlanId,
    title: "New folder",
    origin: { kind: "core" },
    operations: [{ type: "mkdir", path: unwrap(VfsPath.parseText("/media/new")) }],
    conflictPolicy: "skip",
    requiresConfirmation: false,
  };
  return createPlanJob({ id: id as JobId, ownerId, plan, now: 1 });
}

describe("WS /api/v1/events", () => {
  let app: FastifyInstance;
  let source: TestEventSource;

  beforeEach(async () => {
    const clock = new SystemClock();
    source = new TestEventSource();
    const core = createCore({
      roots: new InMemoryRootRegistry([]),
      identity: new SingleUserIdentityProvider(),
      access: new AllowAllAccessPolicy(),
      logger: new RecordingLogger(),
      clock,
      settings: new InMemoryUserSettingsRepository(),
      tabSets: new InMemoryTabSetRepository(),
      bookmarks: new InMemoryBookmarkRepository(),
      userData: new InMemoryUserDataStore([]),
      ...jobTestDeps(clock),
    });
    app = await createHttpServer(core, {
      publicUrl: "https://files.example",
      version: "build-7",
      eventSocket: { events: source, startId: "start-1", helloTimeoutMs: 200 },
    });
    await app.ready();
  });

  afterEach(async () => {
    await app.close();
  });

  const connect = () => app.injectWS("/api/v1/events", { headers: { origin: "https://files.example" } });

  it("answers hello with welcome and sends the owner's events numbered per connection (G23)", async () => {
    const socket = await connect();
    const messages = inbox(socket);
    socket.send(JSON.stringify({ type: "hello", apiVersion: "1.0.0" }));
    expect(await messages.next()).toEqual({
      seq: 0,
      type: "welcome",
      version: 1,
      payload: { apiVersion: API_VERSION, build: "build-7", startId: "start-1", resumed: false },
    });
    source.publish({ type: "job.updated", job: job("someone-elses", "other" as UserId) });
    source.publish({ type: "fs.changed", path: unwrap(VfsPath.parseText("/media/secret")) });
    source.publish({ type: "settings.changed", userId: "other" as UserId, revision: 9 });
    source.publish({ type: "job.updated", job: job("mine", OWNER) });
    source.publish({ type: "settings.changed", userId: OWNER, revision: 3 });
    const first = WsServerMessageSchema.parse(await messages.next());
    expect(first).toMatchObject({ seq: 1, type: "job.updated", payload: { job: { id: "mine" } } });
    expect(await messages.next()).toEqual({
      seq: 2,
      type: "settings.changed",
      version: 1,
      payload: { revision: 3 },
    });
    socket.terminate();
  });

  it("tells a reconnecting client to reload its state: there is no replay in v1", async () => {
    const socket = await connect();
    const messages = inbox(socket);
    socket.send(JSON.stringify({ type: "hello", apiVersion: "1.0.0", lastSeq: 41, startId: "start-0" }));
    expect(await messages.next()).toMatchObject({ seq: 0, type: "welcome", payload: { resumed: false } });
    expect(await messages.next()).toEqual({ seq: 0, type: "resync", version: 1, payload: {} });
    socket.terminate();
  });

  it("closes a connection that does not start with a valid hello, and stops its events", async () => {
    const silent = await connect();
    expect(await inbox(silent).closed).toBe(1008);
    const watcher = await connect();
    const watcherInbox = inbox(watcher);
    watcher.send(JSON.stringify({ type: "watch", paths: [] }));
    expect(await watcherInbox.closed).toBe(1008);
    const garbled = await connect();
    const garbledInbox = inbox(garbled);
    garbled.send("{not json");
    expect(await garbledInbox.closed).toBe(1008);

    const twice = await connect();
    const twiceInbox = inbox(twice);
    twice.send(JSON.stringify({ type: "hello", apiVersion: "1.0.0" }));
    await twiceInbox.next();
    expect(source.listeners.size).toBe(1);
    twice.send(JSON.stringify({ type: "hello", apiVersion: "1.0.0" }));
    expect(await twiceInbox.closed).toBe(1008);
    expect(source.listeners.size).toBe(0);
  });

  it("closes a connection that stops reading with 1013 instead of buffering without bound", async () => {
    await app.listen({ host: "127.0.0.1", port: 0 });
    const address = app.server.address();
    if (address === null || typeof address === "string") throw new Error("No port");
    const client = await rawClient(address.port);
    client.sendText(JSON.stringify({ type: "hello", apiVersion: "1.0.0" }));
    await until(() => source.listeners.size === 1);
    // The client stops reading: the kernel buffers fill, then the server's own buffer grows.
    client.socket.pause();
    for (let index = 0; index < 50_000 && source.listeners.size > 0; index += 1) {
      source.publish({ type: "job.updated", job: job(`mine-${index}`, OWNER) });
    }
    expect(source.listeners.size).toBe(0);
    client.socket.resume();
    // The close frame follows what was buffered: code 1013, "Too far behind".
    await until(() => client.received().includes(closeFrame(1013, "Too far behind")));
    client.socket.destroy();
  });

  it("refuses an upgrade from another origin", async () => {
    await expect(
      app.injectWS("/api/v1/events", { headers: { origin: "https://evil.example" } }),
    ).rejects.toThrow(/403/);
    expect(source.listeners.size).toBe(0);
  });
});
