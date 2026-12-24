import type { Readable, Writable } from "node:stream";
import {
  type DesktopLinkClientMessage,
  type DesktopLinkCoreMessage,
  DesktopLinkCoreMessageSchema,
  LINK_CREDIT_STEP_BYTES,
  LINK_TEXT_MAX_LENGTH,
  LinkFrameDecoder,
  nextStreamId,
} from "@fdash-app/contracts";
import { CreditedIncomingStream } from "./incoming-stream.ts";
import { LinkOutput } from "./link-output.ts";
import { CreditedOutgoingStream, type OutgoingLinkStream } from "./outgoing-stream.ts";
import { WindowTexts } from "./window-texts.ts";

/** The app's ends of the link. */
export interface CoreLinkEnds {
  /** The stdin of the core's process. */
  readonly output: Writable;
  /** Its stdout. */
  readonly input: Readable;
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
  readonly #input: Readable;
  readonly #output: LinkOutput;
  readonly #handlers: CoreLinkHandlers;
  readonly #windows = new Map<string, WindowTexts>();
  readonly #outgoing = new Map<number, CreditedOutgoingStream>();
  /** Streams until both their last frame came and a message claimed them. */
  readonly #incoming = new Map<number, IncomingEntry>();
  /** The parts of a message that is not whole yet. */
  #message: Uint8Array[] = [];
  #nextStream = 1;
  #closed = false;

  constructor(ends: CoreLinkEnds, handlers: CoreLinkHandlers) {
    this.#input = ends.input;
    this.#output = new LinkOutput(ends.output);
    this.#handlers = handlers;
    const decoder = new LinkFrameDecoder({
      message: (bytes, last) => this.#part(bytes, last),
      data: (id, bytes) => this.#data(id, bytes),
      end: (id) => this.#lastFrame(id, (stream) => stream.end()),
      abort: (id) => this.#lastFrame(id, (stream) => stream.fail("The core failed the stream")),
      // `stream.credit` is stricter, so the credit of the frames never holds up a stream to the core.
      credit: () => undefined,
      close: () => this.#close(),
      invalid: (reason) => this.#close(reason),
    });
    ends.input.on("data", (chunk: Buffer) => decoder.push(chunk));
    for (const event of ["end", "close", "error"]) ends.input.on(event, () => this.#close());
    // The core went away; the input tells when, after the last the core sent.
    ends.output.on("error", () => undefined);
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
      (kind, payload) => this.#frame(kind, id, payload),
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
    if (!this.#closed) this.#output.message(message);
  }

  #frame(kind: number, stream: number, payload?: Uint8Array): void {
    if (!this.#closed) this.#output.frame(kind, stream, payload);
  }

  #part(bytes: Uint8Array, last: boolean): void {
    if (this.#closed) return;
    this.#message.push(bytes);
    if (!last) return;
    const whole = Buffer.concat(this.#message);
    this.#message = [];
    let message: unknown;
    try {
      message = JSON.parse(UTF8.decode(whole));
    } catch {
      this.#close("The core sent a message that is not JSON in UTF-8");
      return;
    }
    this.#receive(message);
  }

  #data(id: number, bytes: Uint8Array): void {
    if (this.#closed) return;
    const entry = this.#entry(id);
    if (!entry.stream.push(bytes)) {
      this.#close(`Stream ${id} exceeds its credit`);
      return;
    }
    // The frames have credit too, given on arrival: `stream.credit` already limits what is unread.
    entry.arrived += bytes.length;
    if (entry.arrived < LINK_CREDIT_STEP_BYTES) return;
    this.#output.credit(id, entry.arrived);
    entry.arrived = 0;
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
      entry = { stream, claimed: false, finished: false, arrived: 0 };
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
    this.#output.close();
    this.#input.destroy();
    this.#handlers.onClosed(problem);
  }
}

const LINK_ENDED = "The link to the core has ended";
const UTF8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

interface IncomingEntry {
  readonly stream: CreditedIncomingStream;
  claimed: boolean;
  finished: boolean;
  /** Bytes that arrived since the last credit of the frames. */
  arrived: number;
}
