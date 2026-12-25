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

/** Chunks of a link: whole frames and wrong ones, cut anywhere. */
export function frameChunks(random: Random): number[][] {
  const encoder = new contracts.LinkFrameEncoder();
  const bytes = Array.from({ length: 1 + random.below(4) }, () => {
    const payload = 1 + random.below(6);
    const [kind, stream, length] = random.pick([
      [contracts.LINK_MESSAGE, 0, payload],
      [contracts.LINK_DATA, 1, payload],
      [contracts.LINK_DATA, contracts.MAX_STREAM_ID, payload],
      [contracts.LINK_END, 7, 0],
      [contracts.LINK_ABORT, 7, random.below(contracts.MAX_ABORT_REASON + 1)],
      [contracts.LINK_CREDIT, 7, contracts.LINK_WINDOW_BYTES],
      [contracts.LINK_CLOSE, 0, 0],
    ] as [number, number, number][]);
    const header = [...encoder.header(kind, stream, length)];
    // Anything: a foreign first byte, an unknown kind, a frame out of order, a wrong stream or length.
    if (random.chance(0.1)) header[random.below(header.length)] = random.below(256);
    const hasPayload = kind === contracts.LINK_MESSAGE || kind === contracts.LINK_DATA;
    return [...header, ...Array.from({ length: hasPayload ? payload : 0 }, () => random.below(256))];
  }).flat();
  const chunks: number[][] = [];
  while (bytes.length > 0) chunks.push(bytes.splice(0, 1 + random.below(16)));
  return chunks;
}

/** The frames of a link. */
export function frameCalls(chunks: readonly number[][][]): Calls[] {
  const headers = [
    [contracts.LINK_MESSAGE, 0, contracts.MAX_LINK_MESSAGE_BYTES],
    [contracts.LINK_MESSAGE, 0, contracts.MAX_LINK_MESSAGE_BYTES + 1],
    [contracts.LINK_MESSAGE, 1, 1],
    [contracts.LINK_DATA, contracts.MAX_STREAM_ID, contracts.MAX_LINK_DATA_BYTES],
    [contracts.LINK_DATA, 0xffff_ffff, 1],
    [contracts.LINK_DATA, 1, contracts.MAX_LINK_DATA_BYTES + 1],
    [contracts.LINK_DATA, 1, 0],
    [contracts.LINK_END, 0, 0],
    [contracts.LINK_ABORT, 1, 0],
    [contracts.LINK_ABORT, 1, contracts.MAX_ABORT_REASON],
    [contracts.LINK_ABORT, 1, contracts.MAX_ABORT_REASON + 1],
    [contracts.LINK_CREDIT, 1, contracts.LINK_WINDOW_BYTES],
    [contracts.LINK_CLOSE, 0, 0],
    [contracts.LINK_CLOSE, 1, 0],
  ] as const;
  return [
    callsOf("LinkFrameEncoder", headers, ([kind, stream, length]) => {
      try {
        return [...new contracts.LinkFrameEncoder().header(kind, stream, length)];
      } catch (error) {
        return String((error as Error).message);
      }
    }),
    callsOf(
      "nextStreamId",
      [1, contracts.MAX_STREAM_ID - 1, contracts.MAX_STREAM_ID],
      contracts.nextStreamId,
    ),
    callsOf("LinkFrameDecoder", chunks, (parts) => {
      const events: unknown[] = [];
      const decoder = new contracts.LinkFrameDecoder({
        message: (bytes, last) => events.push(["message", [...bytes], last]),
        data: (id, bytes) => events.push(["data", id, [...bytes]]),
        end: (id) => events.push(["end", id]),
        abort: (id, reason) => events.push(["abort", id, reason]),
        credit: (id, bytes) => events.push(["credit", id, bytes]),
        close: () => events.push(["close"]),
        invalid: (reason) => events.push(["invalid", reason]),
      });
      for (const part of parts) decoder.push(Uint8Array.from(part));
      return events;
    }),
  ];
}
