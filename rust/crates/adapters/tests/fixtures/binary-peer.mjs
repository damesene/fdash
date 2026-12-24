// Transport fixture: the child's side of a MessageTransport. Sends or receives patterned binary
// streams on request and reports what it saw. Always exits after 60 s as a safety net.
import { connectToParent } from "../../../../../apps/plugin-host/src/link/parent-transport.ts";

setTimeout(() => process.exit(3), 60_000).unref();

const CHUNK = 1 << 20;
// Content pattern: 64 KiB segment n holds the byte n % 251. Every chunk sent is a view of one
// buffer made at start (as the bare-pipe baseline sends one buffer), so the timing measures the
// transport and not the allocation of a fresh MiB per chunk. Same code in stream-transport.perf.test.ts.
const SEGMENT = 1 << 16;
const PER_CHUNK = CHUNK / SEGMENT;
const PATTERN = Buffer.alloc((251 + PER_CHUNK) * SEGMENT);
for (let segment = 0; segment < 251 + PER_CHUNK; segment += 1) {
  PATTERN.fill(segment % 251, segment * SEGMENT, (segment + 1) * SEGMENT);
}
const patternChunk = (index) => {
  const start = ((index * PER_CHUNK) % 251) * SEGMENT;
  return PATTERN.subarray(start, start + CHUNK);
};
const patternAt = (offset) => Math.floor(offset / SEGMENT) % 251;
const transport = connectToParent();

/** Receivers check bytes against their offsets ({@link patternAt}). */
async function receive(stream) {
  let bytes = 0;
  let intact = true;
  for await (const chunk of stream) {
    // Pieces may split chunks anywhere: check the first and last byte against their offsets.
    if (chunk[0] !== patternAt(bytes) || chunk[chunk.length - 1] !== patternAt(bytes + chunk.length - 1)) {
      intact = false;
    }
    bytes += chunk.length;
  }
  return { bytes, intact };
}

transport.onStream((stream) => {
  receive(stream).then(
    (result) => transport.send({ type: "received", id: stream.id, ...result }),
    (error) => transport.send({ type: "streamFailed", id: stream.id, message: String(error) }),
  );
});

let finishing = false;

transport.onMessage(async (message) => {
  if (message.type === "send" || message.type === "sendAndExit") {
    const stream = transport.openStream();
    transport.send({ type: "sending", id: stream.id });
    for (let index = 0; index * CHUNK < message.bytes; index += 1) {
      await stream.write(patternChunk(index).subarray(0, message.bytes - index * CHUNK));
    }
    if (message.abort) stream.abort();
    else await stream.end();
    if (message.type === "sendAndExit") {
      // As a job that writes a download: the process ends once everything is written.
      finishing = true;
      transport.close();
    }
    return;
  }
  transport.send({ type: "echo", message });
});
transport.onDisconnect(() => {
  if (!finishing) process.exit(0);
});
transport.send({ type: "ready" });
