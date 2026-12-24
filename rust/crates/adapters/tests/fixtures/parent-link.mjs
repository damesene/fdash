// The link of a fixture to whoever started it, in few lines and without the adapters: Node's IPC channel under
// the Node core, else the frames of `packages/contracts/src/ipc/link-frames.ts` on stdin and stdout
// (messages only).
import { createReadStream, writeSync } from "node:fs";

const HEADER = 12;
const CLOSE = 6;
const forked = process.send !== undefined;
let sequence = 0;

export function send(message) {
  if (forked) {
    process.send(message);
    return;
  }
  const text = Buffer.from(JSON.stringify(message));
  const frame = Buffer.concat([Buffer.from([0xfd, 1]), Buffer.alloc(HEADER - 2), text]);
  frame.writeUInt16BE(sequence, 2);
  frame.writeUInt32BE(text.length, 8);
  sequence += 1;
  for (let written = 0; written < frame.length; ) written += writeSync(1, frame, written);
}

/** After it nothing holds a process that has nothing else to do. */
export function sendLast(message) {
  if (forked) process.send(message, () => process.disconnect());
  else send(message);
}

export function listen(onMessage, onDisconnect) {
  if (forked) {
    process.on("message", onMessage);
    process.on("disconnect", onDisconnect);
    return;
  }
  let bytes = Buffer.alloc(0);
  const input = createReadStream("", { fd: 0 });
  input
    .on("data", (chunk) => {
      bytes = Buffer.concat([bytes, chunk]);
      while (bytes.length >= HEADER && bytes.length >= HEADER + bytes.readUInt32BE(8)) {
        if (bytes[1] === CLOSE) {
          input.destroy();
          return;
        }
        const end = HEADER + bytes.readUInt32BE(8);
        onMessage(JSON.parse(bytes.toString("utf8", HEADER, end)));
        bytes = bytes.subarray(end);
      }
    })
    .on("close", onDisconnect);
}
