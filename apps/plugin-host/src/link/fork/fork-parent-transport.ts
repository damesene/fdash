import { createWriteStream } from "node:fs";
import type { MessageTransport } from "../message-transport.ts";
import { CHILD_BINARY_IN_FD, CHILD_BINARY_OUT_FD } from "./binary-fds.ts";
import { PipeReadStream } from "./pipe-read-stream.ts";
import { StreamTransport } from "./stream-transport.ts";

/**
 * The child's side of the link of a Node child of the Node core, which goes with that core: the only code
 * that touches `process.send` and `process.on("message" | "disconnect")` (an architecture test enforces it).
 * Binary pipes are used through thread pool reads and writes on their descriptors (a file write
 * stream, {@link PipeReadStream}), which work under the Node
 * permission model without network access. Returns `undefined` when the process has no such link.
 */
export function connectToForkingParent(): MessageTransport | undefined {
  if (process.send === undefined) {
    return undefined;
  }
  const output = createWriteStream("", { fd: CHILD_BINARY_OUT_FD, highWaterMark: 1 << 20 });
  const input = new PipeReadStream(CHILD_BINARY_IN_FD);
  // `process.send` is asynchronous: closing waits until every message is written, so a worker's
  // last message (its result) is never lost when it ends right after sending it.
  let unsent = 0;
  let closeWhenSent = false;
  const disconnect = (): void => {
    if (process.connected) process.disconnect?.();
    input.destroy();
  };
  return new StreamTransport(
    {
      send: (message) => {
        if (process.send === undefined || !process.connected) return false;
        unsent += 1;
        return process.send(message, undefined, undefined, () => {
          unsent -= 1;
          if (closeWhenSent && unsent === 0) disconnect();
        });
      },
      onMessage: (listener) => process.on("message", (message: unknown) => listener(message)),
      onDisconnect: (listener) => process.once("disconnect", listener),
      isConnected: () => process.connected,
      close: () => {
        if (unsent === 0) disconnect();
        else closeWhenSent = true;
      },
    },
    output,
    input,
  );
}
