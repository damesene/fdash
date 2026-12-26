import { API_VERSION, type DesktopClientMessage, DesktopClientMessageSchema } from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import { createHttpCoreClient } from "../http-core-client.ts";
import type { RouteTransport } from "../route-transport.ts";
import { DesktopChannel, type PortLike } from "./desktop-channel.ts";
import { portEventSocket } from "./port-event-socket.ts";
import { PortRouteTransport } from "./port-route-transport.ts";

const VERSIONS = { apiVersion: API_VERSION, build: "0.9.0" };

/** A port whose other end is a test core: it sees every message, checked, and answers by hand. */
function fakePort() {
  let receive: ((data: unknown) => void) | null = null;
  const sent: DesktopClientMessage[] = [];
  const raw: unknown[] = [];
  let closed = false;
  const port: PortLike = {
    listen: (next) => {
      receive = next;
    },
    postMessage: (message) => {
      raw.push(message);
      sent.push(DesktopClientMessageSchema.parse(JSON.parse(message)));
    },
    close: () => {
      closed = true;
    },
  };
  return {
    port,
    sent,
    raw,
    isClosed: () => closed,
    answer: (message: unknown) => receive?.(JSON.stringify(message)),
    deliver: (data: unknown) => receive?.(data),
  };
}

const unusedBytes: RouteTransport = {
  send: () => Promise.reject(new Error("no raw requests in this test")),
};

function clientOver(channel: DesktopChannel, bytes: RouteTransport = unusedBytes) {
  return createHttpCoreClient({
    baseUrl: "",
    transport: new PortRouteTransport(channel, bytes),
    newKey: () => "key-1",
  });
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("the desktop channel (CoreClient over IPC)", () => {
  it("calls JSON routes by name as JSON text and validates the reply against the contract", async () => {
    const channel = new DesktopChannel();
    const core = fakePort();
    channel.attach(core.port);
    const versions: unknown[] = [];
    const client = clientOver(channel);
    client.onServerVersions((reported) => versions.push(reported));
    const listing = client.listDirectory({ query: { path: "/media/docs", hidden: "true" } });
    await tick();
    expect(typeof core.raw[0]).toBe("string");
    expect(core.sent[0]).toEqual({
      type: "call",
      id: 1,
      route: "listDirectory",
      request: { query: { path: "/media/docs", hidden: "true" } },
    });
    core.answer({
      type: "reply",
      id: 1,
      outcome: { ok: true, value: { nonsense: true } },
      versions: VERSIONS,
    });
    const result = await listing;
    expect(result.ok).toBe(false);
    expect(!result.ok && result.error.kind).toBe("protocol");
    expect(versions).toEqual([VERSIONS]);
  });

  it("says that the device is a phone with each call", async () => {
    const channel = new DesktopChannel();
    const core = fakePort();
    channel.attach(core.port);
    const transport = new PortRouteTransport(channel, unusedBytes, () => "phone");
    void createHttpCoreClient({ baseUrl: "", transport }).getSettings();
    await tick();
    expect(core.sent[0]).toMatchObject({ route: "getSettings", request: { device: "phone" } });
  });

  it("maps error bodies, sends revisions and idempotency keys, and resends a call lost in a restart", async () => {
    const channel = new DesktopChannel();
    const first = fakePort();
    channel.attach(first.port);
    const client = clientOver(channel);
    const saving = client.saveUserDocument({
      params: { key: "bookmarks" },
      body: { value: { items: [] } },
      revision: 4,
    });
    await tick();
    expect(first.sent[0]).toMatchObject({
      route: "saveUserDocument",
      request: { params: { key: "bookmarks" }, baseRevision: 4, idempotencyKey: "key-1" },
    });
    // The core restarts before it answered: the call goes again over the new port, with the same key.
    const second = fakePort();
    channel.attach(second.port);
    expect(first.isClosed()).toBe(true);
    await tick();
    expect(second.sent[0]).toMatchObject({ route: "saveUserDocument", request: { idempotencyKey: "key-1" } });
    const id = (second.sent[0] as { id: number }).id;
    second.answer({
      type: "reply",
      id,
      outcome: { ok: false, error: { error: { code: "CONFLICT", message: "Changed elsewhere" } } },
      versions: VERSIONS,
    });
    const result = await saving;
    expect(!result.ok && result.error).toMatchObject({ kind: "api", code: "CONFLICT" });
  });

  it("waits for the first port, ignores messages that break the protocol, and hands raw bodies and answers in parts to the scheme", async () => {
    const channel = new DesktopChannel();
    const sentRaw: string[] = [];
    const bytes: RouteTransport = {
      send: async (exchange) => {
        sentRaw.push(exchange.contract.path);
        return { reached: true, ok: true, status: 200, versions: undefined, json: async () => ({}) };
      },
    };
    const client = clientOver(channel, bytes);
    const health = client.health();
    const core = fakePort();
    channel.attach(core.port);
    await tick();
    core.deliver({ type: "reply", id: 1 });
    core.deliver("{not json");
    core.answer({
      type: "reply",
      id: 1,
      outcome: { ok: true, value: { status: "ok", version: "0.9.0" } },
      versions: VERSIONS,
    });
    expect(await health).toEqual({ ok: true, value: { status: "ok", version: "0.9.0" } });
    const file = new File(["abc"], "a.txt");
    await client.sendUploadFile("job-1", 0, file);
    await client.readListing({ path: "/media" }, () => undefined);
    expect(sentRaw).toEqual(["/jobs/:id/files/:index", "/fs/list/parts"]);
    expect(core.sent).toHaveLength(1);
  });

  it("carries an event connection like a WebSocket and closes it when the core restarts", async () => {
    const channel = new DesktopChannel();
    const core = fakePort();
    channel.attach(core.port);
    const socket = portEventSocket(channel, "e1");
    const seen: string[] = [];
    socket.onopen = () => seen.push("open");
    socket.onmessage = (event) => seen.push(String(event.data));
    socket.onclose = () => seen.push("close");
    await tick();
    socket.send('{"type":"hello"}');
    core.answer({ type: "events.message", id: "e1", text: '{"type":"welcome"}' });
    core.answer({ type: "events.message", id: "other", text: "ignored" });
    channel.attach(fakePort().port);
    expect(core.sent).toEqual([
      { type: "events.open", id: "e1" },
      { type: "events.send", id: "e1", text: '{"type":"hello"}' },
    ]);
    expect(seen).toEqual(["open", '{"type":"welcome"}', "close"]);
    const early = portEventSocket(new DesktopChannel(), "e2");
    let closedEarly = false;
    early.onclose = () => {
      closedEarly = true;
    };
    await tick();
    expect(closedEarly).toBe(true);
  });
});
