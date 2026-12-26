import { LINK_ABORT } from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import type { ChannelMessage, ChannelPort } from "../../shared/channel-port.ts";
import { FakeCore, settle } from "../../test-support/fake-core.ts";
import { LinkRelay, MAX_OPEN_SCHEME_REQUESTS } from "./link-relay.ts";

/** The core's end of a page's channel, with the page played by the test. */
class FakePort implements ChannelPort {
  readonly posted: ChannelMessage[] = [];
  closed = false;
  #say: (message: ChannelMessage) => void = () => undefined;
  #leave: () => void = () => undefined;

  post(message: ChannelMessage): void {
    this.posted.push(message);
  }
  onMessage(listener: (message: ChannelMessage) => void): void {
    this.#say = listener;
  }
  onClose(listener: () => void): void {
    this.#leave = listener;
  }
  close(): void {
    this.closed = true;
  }
  pageSays(message: ChannelMessage): void {
    this.#say(message);
  }
  pageLeaves(): void {
    this.#leave();
  }
}

function connected() {
  const core: FakeCore = new FakeCore(
    (report) => {
      if (report.type === "scheme.head") relay.answer(report);
    },
    () => relay.close(),
  );
  const relay = new LinkRelay(core.link);
  return { core, relay };
}

const PAGE = "fdash://app/";
const head = (id: number, more: object = {}) => ({
  type: "scheme.head" as const,
  id,
  status: 200,
  headers: [] as [string, string][],
  ...more,
});

describe("LinkRelay: windows", () => {
  it("passes texts both ways and tells the core when the page leaves", () => {
    const { core, relay } = connected();
    const port = new FakePort();
    relay.openWindow("1", port);
    port.pageSays("question");
    port.pageSays(new Uint8Array(3));
    core.tell({ type: "window.message", windowId: "1", text: "answer" });
    port.pageLeaves();
    expect(port.posted).toEqual(["answer"]);
    expect(core.messages).toEqual([
      { type: "window.open", windowId: "1" },
      { type: "window.message", windowId: "1", text: "question" },
      { type: "window.closed", windowId: "1" },
    ]);
  });

  it("closes the channels when the core is gone, and those that come later", () => {
    const { core, relay } = connected();
    const [early, late] = [new FakePort(), new FakePort()];
    relay.openWindow("1", early);
    core.die();
    relay.openWindow("2", late);
    expect([early.closed, late.closed]).toEqual([true, true]);
  });
});

describe("LinkRelay: requests of the scheme", () => {
  it("sends a request with its body and streams the answer", async () => {
    const { core, relay } = connected();
    const answer = relay.fetch(
      new Request(`${PAGE}up`, { method: "POST", body: "sent", headers: { "x-a": "1" } }),
    );
    await settle();
    const [request] = core.ofType("scheme.request");
    if (request?.type !== "scheme.request" || request.body === undefined) throw new Error("no request");
    expect(request).toMatchObject({ method: "POST", url: `${PAGE}up` });
    expect(request.headers).toContainEqual(["x-a", "1"]);
    expect(core.streams.get(request.body)).toEqual({ bytes: 4, text: "sent", end: "ended" });
    core.tell(head(request.id, { status: 206, headers: [["content-type", "text/x"]], body: 7 }));
    core.data(7, "received");
    core.end(7);
    const response = await answer;
    expect([response.status, response.headers.get("content-type")]).toEqual([206, "text/x"]);
    expect(await response.text()).toBe("received");
  });

  it("answers each request with its own head, whatever the order", async () => {
    const { core, relay } = connected();
    const answers = [relay.fetch(new Request(PAGE)), relay.fetch(new Request(PAGE))];
    await settle();
    core.tell(head(2, { status: 204 }));
    core.tell(head(1, { status: 304 }));
    const responses = await Promise.all(answers);
    expect(responses.map(({ status, body }) => [status, body])).toEqual([
      [304, null],
      [204, null],
    ]);
  });

  it("gives up a request that the page aborts, and the body of an answer that comes too late", async () => {
    const { core, relay } = connected();
    const page = new AbortController();
    const answer = relay.fetch(new Request(PAGE, { signal: page.signal }));
    await settle();
    page.abort();
    expect((await answer).status).toBe(502);
    expect(core.ofType("scheme.cancel")).toEqual([{ type: "scheme.cancel", id: 1 }]);
    core.tell(head(1, { body: 9 }));
    await settle();
    expect(core.ofType("stream.cancel")).toEqual([{ type: "stream.cancel", stream: 9 }]);
  });

  it("fails open requests when the core goes away, and later ones", async () => {
    const { core, relay } = connected();
    const open = relay.fetch(new Request(PAGE));
    await settle();
    core.die();
    expect((await open).status).toBe(502);
    expect((await relay.fetch(new Request(PAGE))).status).toBe(502);
  });

  it("fails an upload whose page goes away", async () => {
    const { core, relay } = connected();
    const body = new ReadableStream({ pull: (controller) => controller.error(new Error("gone")) });
    void relay.fetch(new Request(PAGE, { method: "POST", body, duplex: "half" }));
    await settle();
    expect([...core.streams.values()].map(({ end }) => end)).toEqual(["aborted"]);
    core.die();
  });

  it("asks for a folder at once although all places are taken by pictures and downloads", async () => {
    const { core, relay } = connected();
    const pictures = Array.from({ length: MAX_OPEN_SCHEME_REQUESTS + 1 });
    for (const _ of pictures) void relay.fetch(new Request(PAGE));
    const listing = relay.fetch(new Request(`${PAGE}api/v1/fs/list/parts?path=%2Fmedia`));
    await settle();
    const sent = core.ofType("scheme.request");
    expect(sent).toHaveLength(MAX_OPEN_SCHEME_REQUESTS + 1);
    expect(sent.at(-1)).toMatchObject({ url: `${PAGE}api/v1/fs/list/parts?path=%2Fmedia` });
    core.die();
    expect((await listing).status).toBe(502);
  });

  it("lets a request over the limit wait until the page is done with another one", async () => {
    const { core, relay } = connected();
    const ids = Array.from({ length: MAX_OPEN_SCHEME_REQUESTS }, (_, index) => index + 1);
    const open = ids.map(() => relay.fetch(new Request(PAGE)));
    const later = [1, 2, 3, 4].map(() => relay.fetch(new Request(PAGE)));
    const sent = async () => {
      await settle();
      return core.ofType("scheme.request").length - ids.length;
    };
    expect(await sent()).toBe(0);
    // One without a body, one read to its end, one whose body fails and one that is given up while read.
    core.tell(head(1, { status: 204 }));
    expect(await sent()).toBe(1);
    for (const id of [2, 3, 4]) core.tell(head(id, { body: id }));
    core.data(2, "whole");
    core.end(2);
    core.end(3, LINK_ABORT);
    const [, read, failed, left] = await Promise.all(open.slice(0, 4));
    expect(await sent()).toBe(1);
    expect(await read?.text()).toBe("whole");
    expect(await sent()).toBe(2);
    await expect(failed?.text()).rejects.toThrow();
    expect(await sent()).toBe(3);
    const reader = left?.body?.getReader();
    const reading = reader?.read();
    await reader?.cancel();
    await reading;
    expect(await sent()).toBe(4);
    // Each gave back one place only.
    void relay.fetch(new Request(PAGE));
    expect(await sent()).toBe(4);
    core.die();
    const ends = await Promise.all([...open.slice(4), ...later]);
    expect(new Set(ends.map(({ status }) => status))).toEqual(new Set([502]));
  });
});
