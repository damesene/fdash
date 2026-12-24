import { PassThrough } from "node:stream";
import type { IncomingBinaryStream } from "@fdash-app/application";
import { encodeFrameHeader, FRAME_END, MAX_BUFFERED_BYTES } from "@fdash-app/contracts";
import { afterEach, describe, expect, it, vi } from "vitest";
import { type JsonChannel, StreamTransport } from "./stream-transport.ts";

/** A JSON channel whose peer goes away when the test says so. */
class FakeChannel implements JsonChannel {
  readonly #disconnect: (() => void)[] = [];
  connected = true;

  send(): boolean {
    return this.connected;
  }
  onMessage(): void {
    // No messages in these tests.
  }
  onDisconnect(listener: () => void): void {
    this.#disconnect.push(listener);
  }
  isConnected(): boolean {
    return this.connected;
  }
  close(): void {
    this.peerGone();
  }
  peerGone(): void {
    this.connected = false;
    for (const listener of this.#disconnect.splice(0)) listener();
  }
}

async function readAll(stream: IncomingBinaryStream): Promise<string> {
  const parts: Uint8Array[] = [];
  for await (const chunk of stream) parts.push(chunk);
  return Buffer.concat(parts).toString();
}

function setup() {
  const json = new FakeChannel();
  const input = new PassThrough();
  const transport = new StreamTransport(json, new PassThrough(), input);
  const streams: IncomingBinaryStream[] = [];
  transport.onStream((stream) => streams.push(stream));
  let disconnected = false;
  transport.onDisconnect(() => {
    disconnected = true;
  });
  return { json, input, transport, streams, disconnected: () => disconnected };
}

afterEach(() => void vi.useRealTimers());

describe("StreamTransport when the peer goes away", () => {
  it("still completes a stream whose bytes arrive after the JSON channel closed", async () => {
    const { json, input, streams, disconnected } = setup();
    // The peer exits right after writing its file: the JSON side reports it first (a race the
    // two independent pipes allow, seen under load), the bytes are still in the pipe.
    json.peerGone();
    expect(disconnected()).toBe(false);
    input.write(
      Buffer.concat([encodeFrameHeader(1, 3), Buffer.from("abc"), encodeFrameHeader(1, FRAME_END)]),
    );
    await new Promise((resolve) => setImmediate(resolve));
    const [stream] = streams;
    if (stream === undefined) throw new Error("No stream arrived");
    input.end();
    expect(await readAll(stream)).toBe("abc");
    await new Promise((resolve) => setImmediate(resolve));
    expect(disconnected()).toBe(true);
  });

  it("ends a stream the peer left unfinished with an error once its bytes ended", async () => {
    const { json, input, streams, transport } = setup();
    input.write(Buffer.concat([encodeFrameHeader(1, 2), Buffer.from("ab")]));
    await new Promise((resolve) => setImmediate(resolve));
    const [stream] = streams;
    if (stream === undefined) throw new Error("No stream arrived");
    json.peerGone();
    expect(transport.send({})).toBe(false);
    input.end();
    await expect(readAll(stream)).rejects.toThrow("Transport disconnected");
  });

  /** A frame with so many bytes. */
  const frame = (id: number, bytes: number) =>
    Buffer.concat([encodeFrameHeader(id, bytes), Buffer.alloc(bytes, 7)]);
  /** The input has handed on everything it may. */
  const settled = () => new Promise((resolve) => setImmediate(resolve));

  it("completes a finished stream whose reader is slower than the peer", async () => {
    const { json, input, streams, disconnected } = setup();
    for (let sent = 0; sent <= MAX_BUFFERED_BYTES; sent += 1 << 20) input.write(frame(1, 1 << 20));
    await settled();
    expect(input.isPaused()).toBe(true);
    input.write(frame(1, 1000));
    input.end(encodeFrameHeader(1, FRAME_END));
    json.peerGone();
    // Nobody has read anything until the link has ended.
    await vi.waitFor(() => expect(disconnected()).toBe(true), { interval: 1 });
    const [stream] = streams;
    if (stream === undefined) throw new Error("No stream arrived");
    expect((await readAll(stream)).length).toBe(MAX_BUFFERED_BYTES + (1 << 20) + 1000);
    expect(streams).toHaveLength(1);
  });

  it("still holds up a peer that writes on without an end", async () => {
    const { json, input } = setup();
    json.peerGone();
    const most = 2 * MAX_BUFFERED_BYTES;
    for (let sent = 0; sent < most; sent += 1 << 20) input.write(frame(1, 1 << 20));
    await settled();
    expect(input.isPaused()).toBe(false);
    input.write(frame(1, 1));
    await settled();
    expect(input.isPaused()).toBe(true);
  });

  it("gives up a pipe that does not end, and takes nothing from it after that", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { json, input, streams, disconnected } = setup();
    input.write(frame(1, 3));
    await settled();
    json.peerGone();
    vi.advanceTimersByTime(4_999);
    expect(disconnected()).toBe(false);
    vi.advanceTimersByTime(1);
    expect(disconnected()).toBe(true);
    input.emit("data", Buffer.concat([frame(1, 3), encodeFrameHeader(1, FRAME_END)]));
    expect(streams).toHaveLength(1);
    expect(input.destroyed).toBe(true);
    const [stream] = streams;
    if (stream === undefined) throw new Error("No stream arrived");
    await expect(readAll(stream)).rejects.toThrow("Transport disconnected");
  });

  it("disconnects at once when the incoming bytes had already ended", async () => {
    const { json, input, disconnected } = setup();
    input.end();
    input.resume();
    await new Promise((resolve) => setImmediate(resolve));
    json.peerGone();
    expect(disconnected()).toBe(true);
  });
});
