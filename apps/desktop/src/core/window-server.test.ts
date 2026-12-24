import { MessageChannel } from "node:worker_threads";
import { type CoreEvent, DEFAULT_CRASH_POLICY } from "@fdash-app/application";
import {
  FakeClock,
  FakeIdentityProvider,
  FakePluginHostPool,
  FakeUrlSigner,
  FakeWorkerPool,
  FixedAccessPolicy,
  InMemoryJobRepository,
  InMemoryPlanStore,
  InMemoryPluginAssetReader,
  InMemoryPluginDiscovery,
  InMemoryPluginStateRepository,
  InMemoryRootRegistry,
  InMemoryUserDataStore,
  InMemoryUserSettingsRepository,
  InMemoryVfs,
  RecordingLogger,
  SequentialIdGenerator,
} from "@fdash-app/application/testing";
import {
  API_VERSION,
  type DesktopClientMessage,
  type DesktopCoreMessage,
  DesktopCoreMessageSchema,
  DirectoryListingSchema,
} from "@fdash-app/contracts";
import { createCore, createCoreApi } from "@fdash-app/core-api";
import { afterEach, describe, expect, it } from "vitest";
import { nodeChannel } from "../shared/channel-port.ts";
import { serveWindow } from "./window-server.ts";

/** An event bus for the test: what the core publishes, every session hears. */
function eventBus() {
  const listeners = new Set<(event: CoreEvent) => void>();
  return {
    publish: (event: CoreEvent) => {
      for (const listener of listeners) listener(event);
    },
    subscribe: (listener: (event: CoreEvent) => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

const channels: MessageChannel[] = [];
afterEach(() => {
  for (const channel of channels.splice(0)) channel.port1.close();
});

/** A real core over in-memory adapters, served on one window's channel; the test is the page. */
function windowOnCore() {
  const clock = new FakeClock();
  const bus = eventBus();
  const media = new InMemoryVfs({ rootId: "media" as never, clock }).seedFile("/docs/a.txt", "hello");
  const core = createCore({
    roots: new InMemoryRootRegistry([media]),
    identity: new FakeIdentityProvider(),
    access: new FixedAccessPolicy("allow"),
    logger: new RecordingLogger(),
    clock,
    settings: new InMemoryUserSettingsRepository(),
    userData: new InMemoryUserDataStore([]),
    ids: new SequentialIdGenerator("id"),
    jobs: new InMemoryJobRepository(),
    plans: new InMemoryPlanStore(clock),
    pool: new FakeWorkerPool(),
    events: bus,
    limits: {
      maxConcurrent: 4,
      maxConcurrentPerRoot: 2,
      fastLaneSlots: 2,
      maxWriteFileBytes: 1024 * 1024,
      maxUploadBytes: 1024 * 1024,
      jobRetentionMs: 60_000,
      draftExpiryMs: 60_000,
    },
    plugins: {
      discovery: new InMemoryPluginDiscovery(),
      state: new InMemoryPluginStateRepository(),
      hosts: new FakePluginHostPool(),
      offer: { sdkVersions: ["0.1.0"], capabilities: [] },
      limits: { callTimeoutMs: 5_000, idleMs: 60_000, crashPolicy: DEFAULT_CRASH_POLICY },
      assets: new InMemoryPluginAssetReader(),
      urlSigner: new FakeUrlSigner(),
    },
  });
  const api = createCoreApi(core, { version: "0.9.0", clock });
  const channel = new MessageChannel();
  channels.push(channel);
  serveWindow(
    nodeChannel(channel.port2),
    { api, events: bus, startId: "start-1", version: "0.9.0", logger: new RecordingLogger() },
    "1",
  );
  const received: DesktopCoreMessage[] = [];
  const waiting: (() => void)[] = [];
  channel.port1.on("message", (data: unknown) => {
    received.push(DesktopCoreMessageSchema.parse(JSON.parse(String(data))));
    for (const wake of waiting.splice(0)) wake();
  });
  const send = (message: DesktopClientMessage | Record<string, unknown>) =>
    channel.port1.postMessage(JSON.stringify(message));
  const next = async (count: number) => {
    while (received.length < count) await new Promise<void>((resolve) => waiting.push(resolve));
    return received.slice(0, count);
  };
  return { send, next, received, bus, channel };
}

describe("a window's channel to the core", () => {
  it("serves JSON routes by name with the contracts' validation and reports the versions", async () => {
    const window = windowOnCore();
    window.send({ type: "call", id: 1, route: "listRoots", request: {} });
    window.send({ type: "call", id: 2, route: "listDirectory", request: { query: { path: "/media/docs" } } });
    window.send({ type: "call", id: 3, route: "listDirectory", request: { query: { hidden: "maybe" } } });
    window.send({ type: "call", id: 4, route: "content", request: {} });
    const replies = (await window.next(4)).filter((message) => message.type === "reply");
    const byId = new Map(replies.map((reply) => [reply.id, reply]));
    expect(byId.get(1)?.versions).toEqual({ apiVersion: API_VERSION, build: "0.9.0" });
    expect(byId.get(1)?.outcome.ok).toBe(true);
    const listing = byId.get(2)?.outcome;
    expect(
      listing?.ok && DirectoryListingSchema.parse(listing.value).entries.map((entry) => entry.displayName),
    ).toEqual(["a.txt"]);
    // A malformed request is refused by the contract; a stream route is not served on the channel.
    expect(byId.get(3)?.outcome).toMatchObject({ ok: false, error: { error: { code: "VALIDATION_ERROR" } } });
    expect(byId.get(4)?.outcome).toMatchObject({ ok: false, error: { error: { code: "NOT_FOUND" } } });
  });

  it("speaks the event protocol per connection and ignores what breaks the channel's protocol", async () => {
    const window = windowOnCore();
    window.send({ type: "nonsense" });
    window.send({ type: "events.open", id: "e1" });
    window.send({
      type: "events.send",
      id: "e1",
      text: JSON.stringify({ type: "hello", apiVersion: API_VERSION }),
    });
    const [welcome] = await window.next(1);
    expect(welcome).toMatchObject({ type: "events.message", id: "e1" });
    expect(JSON.parse(welcome?.type === "events.message" ? welcome.text : "{}")).toMatchObject({
      type: "welcome",
      payload: { startId: "start-1", build: "0.9.0" },
    });
    window.send({ type: "events.send", id: "e1", text: "not json" });
    const [, closed] = await window.next(2);
    expect(closed).toEqual({ type: "events.closed", id: "e1", reason: "Invalid message" });
  });

  it("opens the name of an ended event connection again, also before the page hears of the end", async () => {
    const window = windowOnCore();
    const hello = JSON.stringify({ type: "hello", apiVersion: API_VERSION });
    window.send({ type: "events.open", id: "e1" });
    window.send({ type: "events.send", id: "e1", text: "not json" });
    window.send({ type: "events.open", id: "e1" });
    window.send({ type: "events.send", id: "e1", text: hello });
    const [closed, welcome] = await window.next(2);
    expect(closed).toEqual({ type: "events.closed", id: "e1", reason: "Invalid message" });
    expect(welcome).toMatchObject({ type: "events.message", id: "e1" });
  });
});
