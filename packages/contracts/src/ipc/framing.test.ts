import { describe, expect, it } from "vitest";
import {
  encodeFrameHeader,
  FRAME_ABORT,
  FRAME_END,
  FRAME_HEADER_BYTES,
  FrameDecoder,
  type FrameSink,
  MAX_FRAME_PAYLOAD,
  MAX_STREAM_ID,
  nextStreamId,
} from "./framing.ts";

type Event =
  | { readonly type: "data"; readonly id: number; readonly bytes: number[] }
  | { readonly type: "end" | "abort"; readonly id: number }
  | { readonly type: "invalid"; readonly reason: string };

function recorder(): { readonly sink: FrameSink; readonly events: Event[] } {
  const events: Event[] = [];
  return {
    events,
    sink: {
      data: (id, bytes) => events.push({ type: "data", id, bytes: [...bytes] }),
      end: (id) => events.push({ type: "end", id }),
      abort: (id) => events.push({ type: "abort", id }),
      invalid: (reason) => events.push({ type: "invalid", reason }),
    },
  };
}

function frame(id: number, payload: number[] | typeof FRAME_END | typeof FRAME_ABORT): Uint8Array {
  if (typeof payload === "number") return encodeFrameHeader(id, payload);
  return concat([encodeFrameHeader(id, payload.length), Uint8Array.from(payload)]);
}

function concat(parts: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

/** Joins the data events of each stream, so results compare however the chunks were split. */
function merged(events: readonly Event[]): Event[] {
  const out: Event[] = [];
  for (const event of events) {
    const last = out.at(-1);
    if (event.type === "data" && last?.type === "data" && last.id === event.id) {
      out[out.length - 1] = { ...last, bytes: [...last.bytes, ...event.bytes] };
    } else out.push(event);
  }
  return out;
}

describe("frame header", () => {
  it("is the stream id and the length as big-endian u32", () => {
    expect([...encodeFrameHeader(0x0102_0304, 0x0a0b)]).toEqual([1, 2, 3, 4, 0, 0, 0x0a, 0x0b]);
    expect([...encodeFrameHeader(1, FRAME_ABORT)]).toEqual([0, 0, 0, 1, 0xff, 0xff, 0xff, 0xff]);
    expect(encodeFrameHeader(1, FRAME_END)).toHaveLength(FRAME_HEADER_BYTES);
  });

  it("refuses ids and lengths outside the format", () => {
    expect(() => encodeFrameHeader(0, 1)).toThrow(RangeError);
    expect(() => encodeFrameHeader(MAX_STREAM_ID + 1, 1)).toThrow(RangeError);
    expect(() => encodeFrameHeader(1, MAX_FRAME_PAYLOAD + 1)).toThrow(RangeError);
    expect(() => encodeFrameHeader(1, -1)).toThrow(RangeError);
  });
});

describe("stream ids", () => {
  it("run from 1 and wrap past the highest id to 1, never 0 or the abort marker", () => {
    expect(nextStreamId(1)).toBe(2);
    expect(nextStreamId(MAX_STREAM_ID - 1)).toBe(MAX_STREAM_ID);
    expect(nextStreamId(MAX_STREAM_ID)).toBe(1);
    expect(MAX_STREAM_ID).toBeLessThan(FRAME_ABORT);
  });
});

describe("FrameDecoder", () => {
  const wire = concat([
    frame(1, [1, 2, 3]),
    frame(2, [9]),
    frame(1, [4, 5]),
    frame(2, FRAME_ABORT),
    frame(1, FRAME_END),
  ]);
  const expected: Event[] = [
    { type: "data", id: 1, bytes: [1, 2, 3] },
    { type: "data", id: 2, bytes: [9] },
    { type: "data", id: 1, bytes: [4, 5] },
    { type: "abort", id: 2 },
    { type: "end", id: 1 },
  ];

  it("reads interleaved streams with their end and abort frames", () => {
    const { sink, events } = recorder();
    new FrameDecoder(sink).push(wire);
    expect(events).toEqual(expected);
  });

  it("gives the same result however the pipe splits the bytes", () => {
    for (let size = 1; size <= wire.length; size += 1) {
      const { sink, events } = recorder();
      const decoder = new FrameDecoder(sink);
      for (let offset = 0; offset < wire.length; offset += size)
        decoder.push(wire.subarray(offset, offset + size));
      expect(merged(events), `chunks of ${size} bytes`).toEqual(expected);
    }
  });

  it("hands payloads on as views of the pushed chunk, without copying", () => {
    const chunk = frame(7, [1, 2, 3, 4]);
    let seen: Uint8Array | undefined;
    new FrameDecoder({ ...recorder().sink, data: (_id, bytes) => (seen = bytes) }).push(chunk);
    expect(seen?.buffer).toBe(chunk.buffer);
    expect(seen?.byteOffset).toBe(chunk.byteOffset + FRAME_HEADER_BYTES);
  });

  it("takes a frame of the largest payload and refuses a longer one, once", () => {
    const { sink, events } = recorder();
    const decoder = new FrameDecoder(sink);
    decoder.push(encodeFrameHeader(3, MAX_FRAME_PAYLOAD));
    decoder.push(new Uint8Array(MAX_FRAME_PAYLOAD));
    expect(events.filter((event) => event.type === "data").length).toBeGreaterThan(0);
    const header = new Uint8Array(FRAME_HEADER_BYTES);
    new DataView(header.buffer).setUint32(0, 3);
    new DataView(header.buffer).setUint32(4, MAX_FRAME_PAYLOAD + 1);
    decoder.push(header);
    decoder.push(frame(3, [1]));
    expect(events.at(-1)).toMatchObject({ type: "invalid" });
    expect(JSON.stringify(events.at(-1))).toContain("more than");
    expect(decoder.failed).toBe(true);
  });

  it("refuses the reserved stream id 0", () => {
    const { sink, events } = recorder();
    new FrameDecoder(sink).push(new Uint8Array([0, 0, 0, 0, 0, 0, 0, 1, 42]));
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ type: "invalid" });
    expect(JSON.stringify(events[0])).toContain("reserved");
  });
});
