import { createReadStream, createWriteStream } from "node:fs";
import type { MessageTransport } from "@fdash/application";
import { CHILD_BINARY_IN_FD, CHILD_BINARY_OUT_FD } from "./binary-fds.ts";
import { StreamTransport } from "./stream-transport.ts";

/**
 * The child's side of the link set up by `ForkProcessLauncher`: the only code that touches
 * `process.send` and `process.on("message" | "disconnect")` (an architecture test enforces it).
 * Binary pipes are used through file streams on their descriptors, which work under the Node
 * permission model without network access. Returns `undefined` when the process was not started
 * by an fdash launcher.
 */
export function connectToParent(): MessageTransport | undefined {
  if (process.send === undefined) {
    return undefined;
  }
  const output = createWriteStream("", { fd: CHILD_BINARY_OUT_FD, highWaterMark: 1 << 20 });
  const input = createReadStream("", { fd: CHILD_BINARY_IN_FD, highWaterMark: 1 << 20 });
  return new StreamTransport(
    {
      send: (message) => {
        if (process.send === undefined || !process.connected) return false;
        return process.send(message);
      },
      onMessage: (listener) => process.on("message", (message: unknown) => listener(message)),
      onDisconnect: (listener) => process.once("disconnect", listener),
      isConnected: () => process.connected,
      close: () => {
        if (process.connected) process.disconnect?.();
      },
    },
    output,
    input,
  );
}
