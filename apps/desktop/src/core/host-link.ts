import {
  type CoreControlMessage,
  CoreControlMessageSchema,
  type CoreStatusMessage,
} from "@fdash-app/contracts";
import { type ChannelPort, type ElectronPortLike, electronChannel } from "../shared/channel-port.ts";

/** The core process's link to the process that started it. */
export interface HostLink {
  /** Control messages, with the port they carry (a window's channel, a scheme request's). */
  onControl(listener: (message: CoreControlMessage, port: ChannelPort | undefined) => void): void;
  report(status: CoreStatusMessage): void;
}

interface ParentPortLike {
  on(
    event: "message",
    listener: (event: { readonly data: unknown; readonly ports: readonly ElectronPortLike[] }) => void,
  ): unknown;
  postMessage(message: unknown): void;
}

/**
 * The link of the core process: Electron's `process.parentPort` (a utility process). The process
 * test runs the core under plain Node with a stand-in (`test-fixtures/node-core.mjs`).
 */
export function hostLink(): HostLink | undefined {
  const parentPort = (process as { parentPort?: ParentPortLike }).parentPort;
  return parentPort === undefined ? undefined : electronLink(parentPort);
}

function electronLink(parentPort: ParentPortLike): HostLink {
  return {
    onControl: (listener) => {
      parentPort.on("message", (event) => {
        const message = parseControl(event.data);
        const port = event.ports[0];
        if (message !== undefined) listener(message, port === undefined ? undefined : electronChannel(port));
      });
    },
    report: (status) => parentPort.postMessage(JSON.stringify(status)),
  };
}

function parseControl(data: unknown): CoreControlMessage | undefined {
  if (typeof data !== "string") return undefined;
  try {
    const parsed = CoreControlMessageSchema.safeParse(JSON.parse(data));
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}
