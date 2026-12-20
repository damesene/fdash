// Baseline fixture for the transport throughput test: moves raw bytes over the same extra pipes
// (fd 4 in, fd 5 out) with no framing at all. Always exits after 60 s as a safety net.
import { createReadStream, createWriteStream } from "node:fs";

setTimeout(() => process.exit(3), 60_000).unref();

const CHUNK = 1 << 20;

process.on("message", async (message) => {
  if (message.type === "send") {
    const out = createWriteStream("", { fd: 5, highWaterMark: CHUNK });
    const chunk = Buffer.alloc(CHUNK, 7);
    for (let sent = 0; sent < message.bytes; sent += CHUNK) {
      if (!out.write(chunk)) await new Promise((resolve) => out.once("drain", resolve));
    }
    out.end();
    return;
  }
  if (message.type === "sendBase64") {
    // Negative control: the same bytes as base64 inside JSON messages, the path the transport avoids.
    const text = Buffer.alloc(CHUNK, 7).toString("base64");
    for (let sent = 0; sent < message.bytes; sent += CHUNK) {
      if (!process.send({ type: "data", base64: text }))
        await new Promise((resolve) => setImmediate(resolve));
    }
    process.send({ type: "end" });
    return;
  }
  if (message.type === "receive") {
    let bytes = 0;
    for await (const chunk of createReadStream("", { fd: 4, highWaterMark: CHUNK })) bytes += chunk.length;
    process.send({ type: "received", bytes });
  }
});
process.on("disconnect", () => process.exit(0));
process.send({ type: "ready" });
