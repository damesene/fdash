import type { Readable, Writable } from "node:stream";
import {
  type DesktopLinkClientMessage,
  type DesktopLinkCoreMessage,
  DesktopLinkCoreMessageSchema,
  FrameDecoder,
  LINK_TEXT_MAX_LENGTH,
  nextStreamId,
} from "@fdash-app/contracts";
import { CreditedIncomingStream } from "./incoming-stream.ts";
import { CreditedOutgoingStream, type OutgoingLinkStream } from "./outgoing-stream.ts";
import { WindowTexts } from "./window-texts.ts";

/** The app's ends of the link: the IPC channel of the core's process and its two byte pipes. */
export interface CoreLinkEnds {
  /** Sends one JSON message; nothing happens when the channel is closed. */
  send(message: DesktopLinkClientMessage): void;
  onMessage(listener: (message: unknown) => void): void;
  onDisconnect(listener: () => void): void;
  disconnect(): void;
  readonly bytesOut: Writable;
  readonly bytesIn: Readable;
}

/** What the link does not handle itself: the core's reports and the answers to scheme requests. */
export type CoreReport = Extract<DesktopLinkCoreMessage, { type: "ready" | "failed" | "scheme.head" }>;

export interface CoreLinkHandlers {
  readonly onReport: (report: CoreReport) => void;
  /** Called once. `problem` says how the core broke the protocol; without it one side went away. */
  readonly onClosed: (problem?: string) => void;
}

/**
 * The app's side of the link to a native core (`desktop-link.ts`, docs/progress/rust-desktop.md): texts of
 * the windows, byte streams with credit, and the messages that start and end the core. It knows
 * neither Electron nor how the core was started, so it runs in the main process or in a utility process.
 */
export class CoreLink {
  readonly #ends: CoreLinkEnds;
  readonly #handlers: CoreLinkHandlers;
  readonly #windows = new Map<string, WindowTexts>();
  readonly #outgoing = new Map<number, CreditedOutgoingStream>();
  /** Streams until both their last frame came and a message claimed them. */
  readonly #incoming = new Map<number, IncomingEntry>();
  #nextStream = 1;
  #closed = false;

  constructor(ends: CoreLinkEnds, handlers: CoreLinkHandlers) {
    this.#ends = ends;
    this.#handlers = handlers;
    const decoder = new FrameDecoder({
      data: (id, bytes) => {
        if (!this.#closed && !this.#entry(id).stream.push(bytes))
          this.#close(`Stream ${id} exceeds its credit`);
      },
      end: (id) => this.#lastFrame(id, (stream) => stream.end()),
      abort: (id) => this.#lastFrame(id, (stream) => stream.fail("The core failed the stream")),
      invalid: (reason) => this.#close(reason),
    });
    ends.bytesIn.on("data", (chunk: Buffer) => decoder.push(chunk));
    for (const pipe of [ends.bytesIn, ends.bytesOut]) pipe.on("error", () => this.#close());
    ends.onMessage((message) => this.#receive(message));
    ends.onDisconnect(() => this.#close());
  }

  /** Sends a message that is neither about a window nor about a stream of this link. */
  send(
    message: Extract<DesktopLinkClientMessage, { type: "start" | "shutdown" | `scheme.${string}` }>,
  ): void {
    this.#send(message);
  }

  /** A page got a channel; `deliver` hears the core's texts for it, in order. `windowId` is new each time. */
  openWindow(windowId: string, deliver: (text: string) => void): void {
    const onFailed = (): void => this.#close(`The core failed a text for window ${windowId}`);
    this.#windows.set(windowId, new WindowTexts(deliver, onFailed));
    this.#send({ type: "window.open", windowId });
  }

  closeWindow(windowId: string): void {
    const texts = this.#windows.get(windowId);
    if (texts === undefined) return;
    this.#windows.delete(windowId);
    texts.close();
    this.#send({ type: "window.closed", windowId });
  }

  sendWindowText(windowId: string, text: string): void {
    if (this.#closed) return;
    if (text.length <= LINK_TEXT_MAX_LENGTH) {
      this.#send({ type: "window.message", windowId, text });
      return;
    }
    const stream = this.openStream();
    this.#send({ type: "window.stream", windowId, stream: stream.id });
    void stream.write(new TextEncoder().encode(text)).then(() => stream.end());
  }

  /** Opens a stream to the core; the message that names its id announces it. */
  openStream(): OutgoingLinkStream {
    const id = this.#nextStream;
    this.#nextStream = nextStreamId(id);
    const stream = new CreditedOutgoingStream(
      id,
      (header, payload) => this.#frame(header, payload),
      () => this.#outgoing.delete(id),
    );
    if (this.#closed) stream.unwanted();
    else this.#outgoing.set(id, stream);
    return stream;
  }

  /** The bytes of a stream the core announced. Cancel it when it is not read to its end. */
  claimStream(id: number): ReadableStream<Uint8Array> {
    const entry = this.#entry(id);
    entry.claimed = true;
    this.#forgetFinished(id, entry);
    return entry.stream.readable;
  }

  /** Ends the link. A core ends itself then. */
  close(): void {
    this.#close();
  }

  #send(message: DesktopLinkClientMessage): void {
    if (!this.#closed) this.#ends.send(message);
  }

  #frame(header: Uint8Array, payload?: Uint8Array): void {
    if (this.#closed) return;
    const { bytesOut } = this.#ends;
    // One vectored write: written apart, the header costs a system call of its own.
    bytesOut.cork();
    bytesOut.write(header);
    if (payload !== undefined) bytesOut.write(payload);
    bytesOut.uncork();
  }

  #receive(data: unknown): void {
    if (this.#closed) return;
    const parsed = DesktopLinkCoreMessageSchema.safeParse(data);
    if (!parsed.success) {
      this.#close("The core sent an unknown message");
      return;
    }
    const message = parsed.data;
    switch (message.type) {
      case "window.message":
        this.#windows.get(message.windowId)?.push(message.text);
        return;
      case "window.stream": {
        const stream = this.claimStream(message.stream);
        const texts = this.#windows.get(message.windowId);
        // The window may have closed while the text was on its way.
        if (texts === undefined) void stream.cancel();
        else texts.push(stream);
        return;
      }
      // Both may name a stream that has ended meanwhile.
      case "stream.credit":
        this.#outgoing.get(message.stream)?.granted(message.bytes);
        return;
      case "stream.cancel":
        this.#outgoing.get(message.stream)?.unwanted();
        return;
      case "ready":
      case "failed":
      case "scheme.head":
        this.#handlers.onReport(message);
    }
  }

  #entry(id: number): IncomingEntry {
    let entry = this.#incoming.get(id);
    if (entry === undefined) {
      const stream = new CreditedIncomingStream({
        onCredit: (bytes) => this.#send({ type: "stream.credit", stream: id, bytes }),
        onCancel: () => this.#send({ type: "stream.cancel", stream: id }),
      });
      entry = { stream, claimed: false, finished: false };
      if (this.#closed) stream.fail(LINK_ENDED);
      else this.#incoming.set(id, entry);
    }
    return entry;
  }

  #lastFrame(id: number, finish: (stream: CreditedIncomingStream) => void): void {
    if (this.#closed) return;
    const entry = this.#entry(id);
    entry.finished = true;
    finish(entry.stream);
    this.#forgetFinished(id, entry);
  }

  #forgetFinished(id: number, entry: IncomingEntry): void {
    if (entry.claimed && entry.finished) this.#incoming.delete(id);
  }

  #close(problem?: string): void {
    if (this.#closed) return;
    this.#closed = true;
    for (const stream of this.#outgoing.values()) stream.unwanted();
    for (const texts of this.#windows.values()) texts.close();
    for (const { stream } of this.#incoming.values()) stream.fail(LINK_ENDED);
    this.#outgoing.clear();
    this.#incoming.clear();
    this.#windows.clear();
    this.#ends.bytesOut.end();
    this.#ends.bytesIn.destroy();
    this.#ends.disconnect();
    this.#handlers.onClosed(problem);
  }
}

const LINK_ENDED = "The link to the core has ended";

interface IncomingEntry {
  readonly stream: CreditedIncomingStream;
  claimed: boolean;
  finished: boolean;
}
