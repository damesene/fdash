import { describe, expect, it } from "vitest";
import {
  LINK_ABORT,
  LINK_CLOSE,
  LINK_CREDIT,
  LINK_CREDIT_STEP_BYTES,
  LINK_DATA,
  LINK_END,
  LINK_MESSAGE,
  LINK_WINDOW_BYTES,
  LinkFrameDecoder,
  LinkFrameEncoder,
  MAX_ABORT_REASON,
  MAX_LINK_DATA_BYTES,
  MAX_LINK_MESSAGE_BYTES,
  MAX_STREAM_ID,
  nextStreamId,
} from "./link-frames.ts";

type Event = [string, ...unknown[]];

/** Decodes `chunks`; the parts of one payload are joined, so results compare however it was split. */
function decode(chunks: Iterable<Uint8Array>): Event[] {
  const events: Event[] = [];
  let open: number[] | undefined;
  const join = (event: Event, bytes: Uint8Array, last: boolean): void => {
    const payload = open ?? [];
    if (open === undefined) events.push([...event, payload]);
    payload.push(...bytes);
    open = last ? undefined : payload;
  };
  const decoder = new LinkFrameDecoder({
    message: (bytes, last) => join(["message"], bytes, last),
    data: (stream, bytes) => events.push(["data", stream, [...bytes]]),
    end: (stream) => events.push(["end", stream]),
    abort: (stream, reason) => events.push(["abort", stream, reason]),
    credit: (stream, bytes) => events.push(["credit", stream, bytes]),
    close: () => events.push(["close"]),
    invalid: (reason) => events.push(["invalid", reason]),
  });
  for (const chunk of chunks) decoder.push(chunk);
  return events;
}

/** Bytes of a text in ASCII. */
const text = (value: string): Uint8Array => Uint8Array.from(value, (letter) => letter.charCodeAt(0));
const bytesOf = (value: string): number[] => [...text(value)];

function frames(...list: [kind: number, stream: number, payload: string | number][]): Uint8Array {
  const encoder = new LinkFrameEncoder();
  return Uint8Array.from(
    list.flatMap(([kind, stream, payload]) => {
      if (typeof payload === "number") return [...encoder.header(kind, stream, payload)];
      const bytes = bytesOf(payload);
      return [...encoder.header(kind, stream, bytes.length), ...bytes];
    }),
  );
}

describe("stream ids", () => {
  it("run from 1 and wrap past the highest id to 1, never 0", () => {
    expect(nextStreamId(1)).toBe(2);
    expect(nextStreamId(MAX_STREAM_ID - 1)).toBe(MAX_STREAM_ID);
    expect(nextStreamId(MAX_STREAM_ID)).toBe(1);
  });
});

describe("LinkFrameEncoder", () => {
  it("writes mark, kind, sequence, stream and length as big-endian numbers", () => {
    const encoder = new LinkFrameEncoder();
    encoder.header(LINK_MESSAGE, 0, 2);
    expect([...encoder.header(LINK_DATA, 0x01020304, 0x00010203)]).toEqual([
      0xfd, 2, 0, 1, 1, 2, 3, 4, 0, 1, 2, 3,
    ]);
  });

  it("refuses fields outside the format without using up a number", () => {
    const encoder = new LinkFrameEncoder();
    for (const [kind, stream, length] of [
      [0, 1, 1],
      [7, 1, 1],
      [LINK_CLOSE, 1, 0],
      [LINK_MESSAGE, 1, 1],
      [LINK_MESSAGE, 0, 0],
      [LINK_MESSAGE, 0, MAX_LINK_MESSAGE_BYTES + 1],
      [LINK_DATA, 0, 1],
      [LINK_DATA, MAX_STREAM_ID + 1, 1],
      [LINK_DATA, 1, 0],
      [LINK_DATA, 1, MAX_LINK_DATA_BYTES + 1],
      [LINK_END, 1, 1],
      [LINK_ABORT, 1, MAX_ABORT_REASON + 1],
      [LINK_CREDIT, 1, 0],
      [LINK_CREDIT, 1, LINK_WINDOW_BYTES + 1],
    ] as const) {
      expect(() => encoder.header(kind, stream, length)).toThrow(RangeError);
    }
    expect(encoder.header(LINK_END, 1, 0)[3]).toBe(0);
  });
});

describe("LinkFrameDecoder", () => {
  it("gives the same result however the pipe splits the bytes", () => {
    const bytes = frames(
      [LINK_MESSAGE, 0, '{"text":"z"}'],
      [LINK_CREDIT, 7, LINK_WINDOW_BYTES],
      [LINK_END, 7, 0],
      [LINK_ABORT, MAX_STREAM_ID, 0],
      [LINK_ABORT, 7, MAX_ABORT_REASON],
      [LINK_MESSAGE, 0, "[]"],
    );
    const expected = [
      ["message", bytesOf('{"text":"z"}')],
      ["credit", 7, LINK_WINDOW_BYTES],
      ["end", 7],
      ["abort", MAX_STREAM_ID, 0],
      ["abort", 7, MAX_ABORT_REASON],
      ["message", bytesOf("[]")],
    ];
    for (let size = 1; size <= bytes.length; size += 1) {
      const chunks = Array.from({ length: Math.ceil(bytes.length / size) }, (_, index) =>
        bytes.subarray(index * size, (index + 1) * size),
      );
      expect(decode(chunks)).toEqual(expected);
    }
  });

  it("hands payloads on as views of the pushed chunk", () => {
    const chunk = frames([LINK_DATA, 3, "content"]);
    const views: Uint8Array[] = [];
    const ignore = (): void => undefined;
    new LinkFrameDecoder({
      message: ignore,
      data: (_, bytes) => views.push(bytes),
      end: ignore,
      abort: ignore,
      credit: ignore,
      close: ignore,
      invalid: ignore,
    }).push(chunk);
    expect(views.map((view) => view.buffer)).toEqual([chunk.buffer]);
  });

  it("reads nothing after the last frame", () => {
    const bytes = frames([LINK_CLOSE, 0, 0]);
    expect(decode([bytes, text("printed at the end")])).toEqual([["close"]]);
  });

  it("goes on after the highest sequence number", () => {
    const list = Array.from({ length: 65_538 }, () => [LINK_END, 1, 0] as [number, number, number]);
    expect(decode([frames(...list)])).toHaveLength(65_538);
  });

  it("refuses printed text at its first byte", () => {
    const before = frames([LINK_MESSAGE, 0, "{}"]);
    expect(decode([before, text("x")])).toEqual([
      ["message", bytesOf("{}")],
      ["invalid", "Bytes that are no frame of the link"],
    ]);
  });

  it("refuses a frame somebody else wrote with the next one of the sender", () => {
    const encoder = new LinkFrameEncoder();
    const [first, second] = [encoder.header(LINK_END, 1, 0), encoder.header(LINK_END, 2, 0)];
    const forged = new LinkFrameEncoder();
    forged.header(LINK_END, 9, 0);
    expect(decode([first, forged.header(LINK_END, 9, 0), second])).toEqual([
      ["end", 1],
      ["end", 9],
      ["invalid", "Frame 1 where frame 2 was to come"],
    ]);
  });

  it("refuses what follows a payload with foreign bytes in it", () => {
    const encoder = new LinkFrameEncoder();
    const chunks = [
      encoder.header(LINK_DATA, 1, 4),
      text("ab"),
      text("foreign"),
      text("cd"),
      encoder.header(LINK_END, 1, 0),
    ];
    const events = decode(chunks);
    expect(events.at(-1)?.[0]).toBe("invalid");
    expect(events.map(([type]) => type)).not.toContain("end");
  });

  it.each([
    ["an unknown kind", 1, 9, "Frame of the unknown kind 9"],
    ["a message on a stream", 7, 1, "Frame of kind 1 with stream id 1"],
    ["a message that is too long", 8, 0xff, `Frame of kind 1 with length ${0xff000002}`],
  ])("refuses %s, once", (_what, at, byte, reason) => {
    const bytes = frames([LINK_MESSAGE, 0, "{}"]);
    bytes[at] = byte;
    expect(decode([bytes, frames([LINK_END, 1, 0])])).toEqual([["invalid", reason]]);
  });
});

it("a sender whose reader took everything always has credit for a frame", () => {
  expect(LINK_WINDOW_BYTES - LINK_CREDIT_STEP_BYTES).toBeGreaterThanOrEqual(MAX_LINK_DATA_BYTES);
});
