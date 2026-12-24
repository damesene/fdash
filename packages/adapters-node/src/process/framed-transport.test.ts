import { PassThrough } from "node:stream";
import type { IncomingBinaryStream } from "@fdash-app/application";
import {
  LINK_DATA,
  LINK_MESSAGE,
  LINK_WINDOW_BYTES,
  LinkFrameEncoder,
  MAX_LINK_DATA_BYTES,
  MAX_LINK_MESSAGE_BYTES,
} from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import { FramedTransport } from "./framed-transport.ts";

const FRAME = Buffer.alloc(MAX_LINK_DATA_BYTES, 7);

async function settle(): Promise<void> {
  for (let turn = 0; turn < 20; turn += 1) await new Promise((resolve) => setImmediate(resolve));
}

interface End {
  readonly transport: FramedTransport;
  readonly input: PassThrough;
  readonly messages: unknown[];
  readonly streams: IncomingBinaryStream[];
  readonly problems: string[];
  disconnects: number;
}

function end(input: PassThrough, output: PassThrough): End {
  const problems: string[] = [];
  const transport = new FramedTransport(input, output, (problem) => problems.push(problem));
  const it: End = { transport, input, problems, messages: [], streams: [], disconnects: 0 };
  transport.onMessage((message) => it.messages.push(message));
  transport.onStream((stream) => it.streams.push(stream));
  transport.onDisconnect(() => {
    it.disconnects += 1;
  });
  return it;
}

/** Two linked ends. */
function linked(): { readonly parent: End; readonly child: End } {
  const [down, up] = [new PassThrough(), new PassThrough()];
  return { parent: end(up, down), child: end(down, up) };
}

/** One end whose peer the test plays. */
function alone(): End {
  return end(new PassThrough(), new PassThrough().resume());
}

function frame(encoder: LinkFrameEncoder, kind: number, stream: number, payload: string | Buffer): Buffer {
  const bytes = Buffer.from(payload);
  return Buffer.concat([encoder.header(kind, stream, bytes.length), bytes]);
}

async function count(stream: IncomingBinaryStream | undefined): Promise<number> {
  if (stream === undefined) throw new Error("no stream came");
  let bytes = 0;
  for await (const chunk of stream) bytes += chunk.length;
  return bytes;
}

describe("FramedTransport", () => {
  it("carries messages both ways in order, long ones too", async () => {
    const { parent, child } = linked();
    const long = { text: "ž\ud800".repeat(500_000) };
    for (const message of [1, long, null]) parent.transport.send(message);
    child.transport.send(["answer"]);
    await settle();
    expect(child.messages).toEqual([1, long, null]);
    expect(parent.messages).toEqual([["answer"]]);
  });

  it("holds up only the stream nobody reads, and no message", async () => {
    const { parent, child } = linked();
    const slow = parent.transport.openStream();
    let written = false;
    const writing = slow.write(Buffer.alloc(3 * LINK_WINDOW_BYTES)).then(() => {
      written = true;
    });
    await settle();
    const other = parent.transport.openStream();
    parent.transport.send("cancel");
    const sent = other.write(Buffer.alloc(2 * LINK_WINDOW_BYTES)).then(() => other.end());
    await settle();
    expect(child.messages).toEqual(["cancel"]);
    expect(await count(child.streams[1])).toBe(2 * LINK_WINDOW_BYTES);
    await sent;
    expect(written).toBe(false);
    const reading = count(child.streams[0]);
    await writing;
    await slow.end();
    expect(await reading).toBe(3 * LINK_WINDOW_BYTES);
  });

  it("puts a message before the frames that wait", async () => {
    // Nobody reads the pipe yet, so what is written stays in it.
    const pipe = new PassThrough({ highWaterMark: 1 });
    const parent = end(new PassThrough(), pipe);
    const stream = parent.transport.openStream();
    const writing = Promise.all([1, 2, 3, 4].map(() => stream.write(FRAME)));
    parent.transport.send("cancel");
    const heard: string[] = [];
    const child = end(pipe, new PassThrough().resume());
    child.transport.onMessage(() => heard.push("message"));
    const read = async (incoming: IncomingBinaryStream): Promise<void> => {
      for await (const _chunk of incoming) heard.push("bytes");
    };
    child.transport.onStream((incoming) => void read(incoming));
    await writing;
    await settle();
    expect(heard.indexOf("message")).toBeLessThan(3);
    expect(heard.filter((what) => what === "bytes").length).toBeGreaterThanOrEqual(4);
  });

  it("fails an aborted stream, and drops the bytes of a cancelled one", async () => {
    const { parent, child } = linked();
    const [aborted, cancelled] = [parent.transport.openStream(), parent.transport.openStream()];
    await Promise.all([aborted.write(FRAME), cancelled.write(FRAME)]);
    aborted.abort();
    await settle();
    await expect(count(child.streams[0])).rejects.toThrow("Stream aborted by sender");
    child.streams[1]?.cancel();
    // More than its credit: a cancelled stream still grants it.
    await cancelled.write(Buffer.alloc(2 * LINK_WINDOW_BYTES));
    await cancelled.end();
    expect(await count(child.streams[1])).toBe(0);
  });

  it("ends with what was sent before, and fails what is open", async () => {
    const { parent, child } = linked();
    const waiting = parent.transport.openStream();
    const writing = waiting.write(Buffer.alloc(2 * LINK_WINDOW_BYTES));
    await settle();
    child.transport.send("last");
    child.transport.close();
    expect(child.transport.send("late")).toBe(false);
    await expect(writing).rejects.toThrow("Transport disconnected");
    await settle();
    expect(parent.messages).toEqual(["last"]);
    expect([parent.disconnects, child.disconnects]).toEqual([1, 1]);
    expect([...parent.problems, ...child.problems]).toEqual([]);
    await expect(count(child.streams[0])).rejects.toThrow("Transport disconnected");
    await expect(parent.transport.openStream().write(FRAME)).rejects.toThrow("Transport disconnected");
  });

  it.each<[string, (encoder: LinkFrameEncoder) => Buffer[], string]>([
    ["printed text", () => [Buffer.from("hello\n")], "Bytes that are no frame of the link"],
    [
      "a message that is not JSON",
      (encoder) => [frame(encoder, LINK_MESSAGE, 0, "{")],
      "A message that is not JSON in UTF-8",
    ],
    [
      "a message that is not UTF-8",
      (encoder) => [frame(encoder, LINK_MESSAGE, 0, Buffer.from([0x22, 0xff, 0x22]))],
      "A message that is not JSON in UTF-8",
    ],
    [
      "more bytes than the credit",
      (encoder) =>
        Array.from({ length: LINK_WINDOW_BYTES / FRAME.length + 1 }, () =>
          frame(encoder, LINK_DATA, 1, FRAME),
        ),
      "Stream 1 exceeds its credit",
    ],
  ])("ends the link, once, after %s", async (_what, bytes, problem) => {
    const it = alone();
    for (const chunk of bytes(new LinkFrameEncoder())) it.input.write(chunk);
    it.input.write("more");
    await settle();
    expect(it.problems).toEqual([problem]);
    expect(it.disconnects).toBe(1);
    expect(it.transport.send("late")).toBe(false);
  });

  it("ends the link when a message is too long to send", () => {
    const it = alone();
    expect(it.transport.send("x".repeat(MAX_LINK_MESSAGE_BYTES))).toBe(false);
    expect(it.problems).toEqual([expect.stringContaining("A message is too long to send")]);
    expect(it.disconnects).toBe(1);
  });
});
