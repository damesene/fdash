import { PassThrough, Writable } from "node:stream";
import {
  type DesktopLinkClientMessage,
  type DesktopLinkCoreMessage,
  LINK_DATA,
  LINK_END,
  LINK_MESSAGE,
  LinkFrameDecoder,
  LinkFrameEncoder,
} from "@fdash-app/contracts";
import { CoreLink, type CoreReport } from "../shared/core-link/core-link.ts";

/** The core's side of a link, driven by the test. */
export class FakeCore {
  readonly messages: DesktopLinkClientMessage[] = [];
  readonly reports: CoreReport[] = [];
  readonly closed: (string | undefined)[] = [];
  /** Bytes of each stream from the core that the app granted again. */
  readonly granted = new Map<number, number>();
  /** The app has said that it sends nothing more. */
  ended = false;
  readonly #toApp = new PassThrough();
  readonly #encoder = new LinkFrameEncoder();
  /** What arrived on each stream from the app: bytes, and how it ended. */
  readonly streams = new Map<number, { bytes: number; text: string; end?: "ended" | "aborted" }>();
  readonly link: CoreLink;

  /** `onReport` hears the core's reports, which are also kept in `reports`. */
  constructor(
    onReport: (report: CoreReport) => void = () => undefined,
    onClosed: () => void = () => undefined,
  ) {
    const stream = (id: number) => {
      const found = this.streams.get(id) ?? { bytes: 0, text: "" };
      this.streams.set(id, found);
      return found;
    };
    let text = "";
    const decoder = new LinkFrameDecoder({
      message: (bytes, last) => {
        text += Buffer.from(bytes).toString("latin1");
        if (!last) return;
        this.messages.push(JSON.parse(Buffer.from(text, "latin1").toString()) as DesktopLinkClientMessage);
        text = "";
      },
      credit: (id, bytes) => {
        this.granted.set(id, (this.granted.get(id) ?? 0) + bytes);
      },
      close: () => {
        this.ended = true;
      },
      data: (id, bytes) => {
        stream(id).bytes += bytes.length;
        stream(id).text += Buffer.from(bytes).toString("latin1");
      },
      end: (id) => {
        stream(id).end = "ended";
      },
      abort: (id) => {
        stream(id).end = "aborted";
      },
      invalid: (reason) => {
        throw new Error(reason);
      },
    });
    const toCore = new Writable({
      write: (chunk: Buffer, _encoding, written) => {
        decoder.push(chunk);
        written();
      },
    });
    this.link = new CoreLink(
      { output: toCore, input: this.#toApp },
      {
        onReport: (report) => {
          this.reports.push(report);
          onReport(report);
        },
        onClosed: (problem) => {
          this.closed.push(problem);
          onClosed();
        },
      },
    );
  }

  tell(message: DesktopLinkCoreMessage | Record<string, unknown>): void {
    this.send(LINK_MESSAGE, 0, JSON.stringify(message));
  }

  die(): void {
    this.#toApp.emit("end");
  }

  data(id: number, payload: Uint8Array | string): void {
    this.send(LINK_DATA, id, payload);
  }

  end(id: number, how: number = LINK_END): void {
    this.send(how, id);
  }

  /** Any frame. */
  send(kind: number, id: number, payload: Uint8Array | string = ""): void {
    const bytes = Buffer.from(payload);
    this.arrive(Buffer.concat([this.#encoder.header(kind, id, bytes.length), bytes]));
  }

  /** Hands bytes to the app at once, as they come from the pipe. */
  arrive(bytes: Uint8Array): void {
    this.#toApp.emit("data", Buffer.from(bytes));
  }

  ofType(type: DesktopLinkClientMessage["type"]): DesktopLinkClientMessage[] {
    return this.messages.filter((message) => message.type === type);
  }
}

/** Lets pipes and promises that need no time run dry. */
export async function settle(): Promise<void> {
  for (let turn = 0; turn < 20; turn += 1) await new Promise((resolve) => setImmediate(resolve));
}
