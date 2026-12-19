// Transport fixture: the child's side of a MessageTransport. Sends or receives patterned binary
// streams on request and reports what it saw. Always exits after 60 s as a safety net.
import { connectToParent } from "../src/process/parent-transport.ts";

setTimeout(() => process.exit(3), 60_000).unref();

const CHUNK = 1 << 20;
const patternAt = (offset) => Math.floor(offset / CHUNK) % 251;
const transport = connectToParent();

/** Chunk `index` is filled with `index % 251`; receivers check bytes against their offsets. */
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

transport.onMessage(async (message) => {
  if (message.type === "send") {
    const stream = transport.openStream();
    transport.send({ type: "sending", id: stream.id });
    for (let index = 0; index * CHUNK < message.bytes; index += 1) {
      await stream.write(Buffer.alloc(CHUNK, index % 251));
    }
    if (message.abort) stream.abort();
    else await stream.end();
    return;
  }
  transport.send({ type: "echo", message });
});
transport.onDisconnect(() => process.exit(0));
transport.send({ type: "ready" });
