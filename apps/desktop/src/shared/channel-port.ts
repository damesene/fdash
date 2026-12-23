/** A message on a channel: JSON text (control) or bytes (a body frame). */
export type ChannelMessage = string | Uint8Array;

/**
 * One end of a message channel between the desktop app's processes, independent of where it
 * comes from: an Electron `MessagePortMain` in the app, a Node `MessagePort` in tests.
 */
export interface ChannelPort {
  post(message: ChannelMessage): void;
  /** Delivers every message; anything that is neither text nor bytes is dropped. */
  onMessage(listener: (message: ChannelMessage) => void): void;
  /** Called once when the other end went away (its window or process closed). */
  onClose(listener: () => void): void;
  close(): void;
}

/** The parts of Electron's `MessagePortMain` a channel uses (structural, so no Electron import here). */
export interface ElectronPortLike {
  postMessage(message: unknown): void;
  on(event: "message", listener: (event: { readonly data: unknown }) => void): unknown;
  on(event: "close", listener: () => void): unknown;
  start(): void;
  close(): void;
}

/** An Electron `MessagePortMain` as a {@link ChannelPort}; starts delivering messages at once. */
export function electronChannel(port: ElectronPortLike): ChannelPort {
  const channel: ChannelPort = {
    post: (message) => port.postMessage(message),
    onMessage: (listener) => {
      port.on("message", (event) => {
        const message = asChannelMessage(event.data);
        if (message !== undefined) listener(message);
      });
      port.start();
    },
    onClose: (listener) => {
      port.on("close", listener);
    },
    close: () => port.close(),
  };
  return channel;
}

/** The parts of Node's `worker_threads` `MessagePort` a channel uses (tests and Node mode). */
export interface NodePortLike {
  postMessage(message: unknown): void;
  on(event: "message", listener: (data: unknown) => void): unknown;
  on(event: "close", listener: () => void): unknown;
  close(): void;
}

/** A Node `MessagePort` as a {@link ChannelPort}. */
export function nodeChannel(port: NodePortLike): ChannelPort {
  return {
    post: (message) => port.postMessage(message),
    onMessage: (listener) => {
      port.on("message", (data) => {
        const message = asChannelMessage(data);
        if (message !== undefined) listener(message);
      });
    },
    onClose: (listener) => {
      port.on("close", listener);
    },
    close: () => port.close(),
  };
}

function asChannelMessage(data: unknown): ChannelMessage | undefined {
  if (typeof data === "string" || data instanceof Uint8Array) return data;
  // A structured clone may deliver a byte view as a plain ArrayBuffer.
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  return undefined;
}
