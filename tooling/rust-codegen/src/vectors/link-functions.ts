import * as contracts from "@fdash-app/contracts";
import { type Calls, callsOf } from "./lines.ts";
import type { Random } from "./random.ts";

/** Reading the version of a peer. */
export function workerProtocolCalls(): Calls[] {
  const versions = [10, 11.5, "10", null, { a: [1] }, "\ud800"];
  const messages = [
    null,
    1,
    [],
    {},
    ...versions.flatMap((protocolVersion) =>
      ["ready", "start", 1].map((type) => ({ type, protocolVersion })),
    ),
    { type: "ready" },
  ];
  return [
    callsOf("announcedWorkerProtocolVersion", messages, (raw) =>
      contracts.announcedWorkerProtocolVersion(raw, "ready"),
    ),
    callsOf("incompatibleWorkerProtocolDetails", versions, (worker) =>
      contracts.incompatibleWorkerProtocolDetails({ worker, server: undefined }),
    ),
  ];
}

/** Chunks of a pipe: whole frames and wrong ones, cut anywhere. */
export function frameChunks(random: Random): number[][] {
  const bytes = Array.from({ length: 1 + random.below(4) }, () => {
    const payload = random.below(6);
    const [id, length] = random.pick([
      [1, payload],
      [2, payload],
      [contracts.MAX_STREAM_ID, payload],
      [7, contracts.FRAME_END],
      [7, contracts.FRAME_ABORT],
      [3, payload],
      ...(random.chance(0.2)
        ? [
            [0, 1],
            [0xffff_ffff, 1],
            [1, contracts.MAX_FRAME_PAYLOAD + 1],
          ]
        : []),
    ] as [number, number][]);
    const header = new Uint8Array(8);
    new DataView(header.buffer).setUint32(0, id);
    new DataView(header.buffer).setUint32(4, length);
    return [...header, ...Array.from({ length: length === payload ? payload : 0 }, () => random.below(256))];
  }).flat();
  const chunks: number[][] = [];
  while (bytes.length > 0) chunks.push(bytes.splice(0, 1 + random.below(12)));
  return chunks;
}

/** The binary framing of a link. */
export function frameCalls(chunks: readonly number[][][]): Calls[] {
  const headers = [
    [1, 0],
    [1, contracts.FRAME_ABORT],
    [contracts.MAX_STREAM_ID, contracts.MAX_FRAME_PAYLOAD],
    [0, 1],
    [0xffff_ffff, 1],
    [1, contracts.MAX_FRAME_PAYLOAD + 1],
  ] as const;
  return [
    callsOf("encodeFrameHeader", headers, ([id, length]) => {
      try {
        return [...contracts.encodeFrameHeader(id, length)];
      } catch (error) {
        return String((error as Error).message);
      }
    }),
    callsOf(
      "nextStreamId",
      [1, contracts.MAX_STREAM_ID - 1, contracts.MAX_STREAM_ID],
      contracts.nextStreamId,
    ),
    callsOf("FrameDecoder", chunks, (parts) => {
      const events: unknown[] = [];
      const decoder = new contracts.FrameDecoder({
        data: (id, bytes) => events.push(["data", id, [...bytes]]),
        end: (id) => events.push(["end", id]),
        abort: (id) => events.push(["abort", id]),
        invalid: (reason) => events.push(["invalid", reason]),
      });
      for (const part of parts) decoder.push(Uint8Array.from(part));
      return events;
    }),
  ];
}
