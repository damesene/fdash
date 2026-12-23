import type { ChannelMessage, ChannelPort } from "../shared/channel-port.ts";

/** A message of {@link LinkedChannels} on a Node process IPC link (advanced serialisation). */
export type LinkMessage =
  | { readonly link: "text"; readonly text: string; readonly channel?: string }
  | { readonly link: "data"; readonly channel: string; readonly message: ChannelMessage }
  | { readonly link: "close"; readonly channel: string };

/**
 * Message channels multiplexed over one Node process IPC link, for running the desktop app's core
 * under plain Node in the process test: Electron hands real ports to its utility process, the
 * Node child gets these instead (`test-fixtures/node-core.mjs`). Both ends use this class.
 */
export class LinkedChannels {
  readonly #send: (message: LinkMessage) => void;
  readonly #channels = new Map<
    string,
    { readonly message: ((message: ChannelMessage) => void)[]; readonly close: (() => void)[] }
  >();

  constructor(send: (message: LinkMessage) => void) {
    this.#send = send;
  }

  /** The local end of channel `id` (created on first use). */
  channel(id: string): ChannelPort {
    const listeners = this.#listeners(id);
    return {
      post: (message) => this.#send({ link: "data", channel: id, message }),
      onMessage: (listener) => listeners.message.push(listener),
      onClose: (listener) => listeners.close.push(listener),
      close: () => {
        if (!this.#channels.has(id)) return;
        this.#send({ link: "close", channel: id });
        this.#closed(id);
      },
    };
  }

  /** Delivers a message that arrived on the link; returns the text of a `text` message. */
  dispatch(message: LinkMessage): { readonly text: string; readonly channel?: string } | undefined {
    if (message.link === "text") return message;
    if (message.link === "close") {
      this.#closed(message.channel);
      return undefined;
    }
    const data = message.message instanceof Uint8Array ? message.message : String(message.message);
    for (const listener of this.#channels.get(message.channel)?.message ?? []) listener(data);
    return undefined;
  }

  #listeners(id: string) {
    let listeners = this.#channels.get(id);
    if (listeners === undefined) {
      listeners = { message: [], close: [] };
      this.#channels.set(id, listeners);
    }
    return listeners;
  }

  #closed(id: string): void {
    const listeners = this.#channels.get(id);
    this.#channels.delete(id);
    for (const listener of listeners?.close ?? []) listener();
  }
}
