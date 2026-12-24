import { PassThrough } from "node:stream";
import {
  BYTE_FRAME_MAX_BYTES,
  type DesktopLinkClientMessage,
  type DesktopLinkCoreMessage,
  encodeFrameHeader,
  FRAME_ABORT,
  FRAME_END,
  FrameDecoder,
  LINK_STREAM_WINDOW_BYTES,
  LINK_TEXT_MAX_LENGTH,
} from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import { CoreLink, type CoreReport } from "./core-link.ts";

/** The core's side of a link, driven by the test. */
class FakeCore {
  readonly messages: DesktopLinkClientMessage[] = [];
  readonly reports: CoreReport[] = [];
  readonly closed: (string | undefined)[] = [];
  readonly toCore = new PassThrough();
  readonly toApp = new PassThrough();
  /** What arrived on each stream from the app: bytes, and how it ended. */
  readonly streams = new Map<number, { bytes: number; text: string; end?: "ended" | "aborted" }>();
  readonly link: CoreLink;
  #tell: (message: unknown) => void = () => undefined;
  #disconnect: () => void = () => undefined;

  constructor() {
    const stream = (id: number) => {
      const found = this.streams.get(id) ?? { bytes: 0, text: "" };
      this.streams.set(id, found);
      return found;
    };
    const decoder = new FrameDecoder({
      data: (id, bytes) => {
        stream(id).bytes += bytes.length;
        stream(id).text += Buffer.from(bytes).toString("latin1");
      },
      end: (id) => {
        stream(id).end = "ended";
      },
      abort: (id) => {
        stream(id).end = "aborted";
      },
      invalid: (reason) => {
        throw new Error(reason);
      },
    });
    this.toCore.on("data", (chunk: Buffer) => decoder.push(chunk));
    this.link = new CoreLink(
      {
        send: (message) => this.messages.push(message),
        onMessage: (listener) => {
          this.#tell = listener;
        },
        onDisconnect: (listener) => {
          this.#disconnect = listener;
        },
        disconnect: () => undefined,
        bytesOut: this.toCore,
        bytesIn: this.toApp,
      },
      { onReport: (report) => this.reports.push(report), onClosed: (problem) => this.closed.push(problem) },
    );
  }

  tell(message: DesktopLinkCoreMessage | Record<string, unknown>): void {
    this.#tell(message);
  }

  die(): void {
    this.#disconnect();
  }

  data(id: number, payload: Uint8Array | string): void {
    const bytes = Buffer.from(payload);
    this.toApp.write(Buffer.concat([encodeFrameHeader(id, bytes.length), bytes]));
  }

  end(id: number, how: number = FRAME_END): void {
    this.toApp.write(encodeFrameHeader(id, how));
  }

  ofType(type: DesktopLinkClientMessage["type"]): DesktopLinkClientMessage[] {
    return this.messages.filter((message) => message.type === type);
  }
}

/** Lets pipes and promises that need no time run dry. */
async function settle(): Promise<void> {
  for (let turn = 0; turn < 20; turn += 1) await new Promise((resolve) => setImmediate(resolve));
}

const frame = (byte = 1): Uint8Array => new Uint8Array(BYTE_FRAME_MAX_BYTES).fill(byte);
const FRAMES_IN_WINDOW = LINK_STREAM_WINDOW_BYTES / BYTE_FRAME_MAX_BYTES;

describe("CoreLink: windows", () => {
  it("opens a window, passes its texts on and ends it", () => {
    const core = new FakeCore();
    const texts: string[] = [];
    core.link.openWindow("1", (text) => texts.push(text));
    core.link.sendWindowText("1", "question");
    core.tell({ type: "window.message", windowId: "1", text: "answer" });
    core.tell({ type: "window.message", windowId: "2", text: "for nobody" });
    core.link.closeWindow("1");
    core.link.closeWindow("1");
    core.tell({ type: "window.message", windowId: "1", text: "late" });
    expect(texts).toEqual(["answer"]);
    expect(core.messages).toEqual([
      { type: "window.open", windowId: "1" },
      { type: "window.message", windowId: "1", text: "question" },
      { type: "window.closed", windowId: "1" },
    ]);
  });

  it("sends a long text as a byte stream, one at the limit as a message", async () => {
    const core = new FakeCore();
    core.link.sendWindowText("1", "a".repeat(LINK_TEXT_MAX_LENGTH));
    const long = "ř".repeat(LINK_TEXT_MAX_LENGTH + 1);
    core.link.sendWindowText("1", long);
    await settle();
    expect(core.messages.map((message) => message.type)).toEqual(["window.message", "window.stream"]);
    const stream = core.streams.get(1);
    expect(stream?.end).toBe("ended");
    expect(Buffer.from(stream?.text ?? "", "latin1").toString("utf8")).toBe(long);
  });

  it("delivers a window's texts in the order of their messages, other windows without waiting", async () => {
    const core = new FakeCore();
    const texts: string[] = [];
    core.link.openWindow("1", (text) => texts.push(`1 ${text}`));
    core.link.openWindow("2", (text) => texts.push(`2 ${text}`));
    core.tell({ type: "window.stream", windowId: "1", stream: 7 });
    core.tell({ type: "window.message", windowId: "1", text: "second" });
    core.tell({ type: "window.message", windowId: "2", text: "free" });
    // A character split over two frames.
    const bytes = Buffer.from("ž");
    core.data(7, bytes.subarray(0, 1));
    await settle();
    expect(texts).toEqual(["2 free"]);
    core.data(7, bytes.subarray(1));
    core.end(7);
    await settle();
    expect(texts).toEqual(["2 free", "1 ž", "1 second"]);
  });

  it("takes a text whose stream came before its message", async () => {
    const core = new FakeCore();
    const texts: string[] = [];
    core.link.openWindow("1", (text) => texts.push(text));
    core.data(3, "early");
    core.end(3);
    await settle();
    core.tell({ type: "window.stream", windowId: "1", stream: 3 });
    await settle();
    expect(texts).toEqual(["early"]);
  });

  it("cancels the texts on their way to a window that closed", async () => {
    const core = new FakeCore();
    const texts: string[] = [];
    core.link.openWindow("1", (text) => texts.push(text));
    core.tell({ type: "window.stream", windowId: "1", stream: 1 });
    core.tell({ type: "window.stream", windowId: "1", stream: 2 });
    await settle();
    core.link.closeWindow("1");
    core.tell({ type: "window.stream", windowId: "1", stream: 3 });
    await settle();
    expect(core.ofType("stream.cancel")).toEqual(
      [1, 2, 3].map((stream) => ({ type: "stream.cancel", stream })),
    );
    // What was already sent is dropped.
    core.data(1, "late");
    core.end(1);
    await settle();
    expect(texts).toEqual([]);
    expect(core.closed).toEqual([]);
  });
});

describe("CoreLink: streams from the core", () => {
  it("grants credit only for what its reader took", async () => {
    const core = new FakeCore();
    const reader = core.link.claimStream(1).getReader();
    for (let n = 0; n < FRAMES_IN_WINDOW; n += 1) core.data(1, frame(n));
    await settle();
    expect(core.ofType("stream.credit")).toEqual([]);
    let read = 0;
    while (read < LINK_STREAM_WINDOW_BYTES) read += (await reader.read()).value?.length ?? 0;
    const granted = core.ofType("stream.credit").map((message) => ("bytes" in message ? message.bytes : 0));
    expect(granted.reduce((sum, bytes) => sum + bytes, 0)).toBeGreaterThan(
      LINK_STREAM_WINDOW_BYTES - BYTE_FRAME_MAX_BYTES,
    );
    core.end(1);
    expect((await reader.read()).done).toBe(true);
  });

  it("does not let stopped readers hold up another stream", async () => {
    const core = new FakeCore();
    // More than the 8 MiB at which other links pause their pipe.
    for (let id = 1; id <= 9; id += 1) {
      core.link.claimStream(id);
      for (let n = 0; n < FRAMES_IN_WINDOW; n += 1) core.data(id, frame());
    }
    core.data(10, "thumbnail");
    core.end(10);
    expect(await new Response(core.link.claimStream(10)).text()).toBe("thumbnail");
    expect(core.closed).toEqual([]);
  });

  it("ends the link when the core exceeds the credit of a stream", async () => {
    const core = new FakeCore();
    const reader = core.link.claimStream(1).getReader();
    for (let n = 0; n < FRAMES_IN_WINDOW; n += 1) core.data(1, frame());
    core.data(1, "x");
    await settle();
    expect(core.closed).toEqual(["Stream 1 exceeds its credit"]);
    await expect(
      (async () => {
        while (!(await reader.read()).done);
      })(),
    ).rejects.toThrow("The link to the core has ended");
  });

  it("fails a stream the core aborts after its bytes, and cancels one whose reader stops", async () => {
    const core = new FakeCore();
    const reader = core.link.claimStream(1).getReader();
    core.data(1, "part");
    core.end(1, FRAME_ABORT);
    expect(Buffer.from((await reader.read()).value ?? []).toString()).toBe("part");
    await expect(reader.read()).rejects.toThrow("The core failed the stream");
    await core.link.claimStream(2).cancel();
    expect(core.messages).toEqual([{ type: "stream.cancel", stream: 2 }]);
  });
});

describe("CoreLink: streams to the core", () => {
  it("waits for credit, and other streams go on", async () => {
    const core = new FakeCore();
    const stream = core.link.openStream();
    let written: boolean | undefined;
    void stream.write(new Uint8Array(LINK_STREAM_WINDOW_BYTES + 1)).then((more) => {
      written = more;
    });
    await settle();
    expect(core.streams.get(stream.id)?.bytes).toBe(LINK_STREAM_WINDOW_BYTES);
    expect(written).toBeUndefined();
    const other = core.link.openStream();
    expect(await other.write(new Uint8Array(5))).toBe(true);
    core.tell({ type: "stream.credit", stream: stream.id, bytes: BYTE_FRAME_MAX_BYTES });
    await settle();
    expect(written).toBe(true);
    stream.end();
    other.abort();
    await settle();
    expect(core.streams.get(stream.id)).toMatchObject({ bytes: LINK_STREAM_WINDOW_BYTES + 1, end: "ended" });
    expect(core.streams.get(other.id)).toMatchObject({ bytes: 5, end: "aborted" });
  });

  it("stops writing when the core cancels the stream", async () => {
    const core = new FakeCore();
    const stream = core.link.openStream();
    const written = stream.write(new Uint8Array(LINK_STREAM_WINDOW_BYTES + 1));
    core.tell({ type: "stream.cancel", stream: stream.id });
    expect(await written).toBe(false);
    expect(await stream.write(new Uint8Array(1))).toBe(false);
  });
});

describe("CoreLink: reports and the end", () => {
  it("passes the core's reports on and sends the app's messages", () => {
    const core = new FakeCore();
    core.link.send({ type: "shutdown" });
    core.tell({ type: "ready", version: "1.2.3" });
    expect(core.reports).toEqual([{ type: "ready", version: "1.2.3" }]);
    expect(core.messages).toEqual([{ type: "shutdown" }]);
  });

  it.each<[string, (core: FakeCore) => void, string]>([
    ["an unknown message", (core) => core.tell({ type: "nonsense" }), "The core sent an unknown message"],
    [
      "a text the core failed",
      (core) => {
        core.tell({ type: "window.stream", windowId: "1", stream: 1 });
        core.end(1, FRAME_ABORT);
      },
      "The core failed a text for window 1",
    ],
  ])("ends the link after %s", async (_what, act, problem) => {
    const core = new FakeCore();
    core.link.openWindow("1", () => undefined);
    act(core);
    await settle();
    expect(core.closed).toEqual([problem]);
  });

  it("fails everything open when the core dies, once, and sends nothing after", async () => {
    const core = new FakeCore();
    const texts: string[] = [];
    core.link.openWindow("1", (text) => texts.push(text));
    const reading = core.link.claimStream(1).getReader().read();
    const writing = core.link.openStream().write(new Uint8Array(LINK_STREAM_WINDOW_BYTES + 1));
    core.tell({ type: "window.stream", windowId: "1", stream: 2 });
    core.die();
    core.die();
    await expect(reading).rejects.toThrow("The link to the core has ended");
    expect(await writing).toBe(false);
    const sent = core.messages.length;
    core.link.sendWindowText("1", "late");
    expect(await core.link.openStream().write(new Uint8Array(1))).toBe(false);
    await expect(core.link.claimStream(9).getReader().read()).rejects.toThrow(
      "The link to the core has ended",
    );
    await settle();
    expect(core.closed).toEqual([undefined]);
    expect(core.messages).toHaveLength(sent);
    expect(texts).toEqual([]);
  });
});
