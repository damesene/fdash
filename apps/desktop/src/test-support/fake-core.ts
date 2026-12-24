import { PassThrough } from "node:stream";
import {
  type DesktopLinkClientMessage,
  type DesktopLinkCoreMessage,
  encodeFrameHeader,
  FRAME_END,
  FrameDecoder,
} from "@fdash-app/contracts";
import { CoreLink, type CoreReport } from "../shared/core-link/core-link.ts";

/** The core's side of a link, driven by the test. */
export class FakeCore {
  readonly messages: DesktopLinkClientMessage[] = [];
  readonly reports: CoreReport[] = [];
  readonly closed: (string | undefined)[] = [];
  readonly toCore = new PassThrough();
  readonly toApp = new PassThrough();
  /** What arrived on each stream from the app: bytes, and how it ended. */
  readonly streams = new Map<number, { bytes: number; text: string; end?: "ended" | "aborted" }>();
  readonly link: CoreLink;
  #tell: (message: unknown) => void = () => undefined;
  #disconnect: () => void = () => undefined;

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
    const decoder = new FrameDecoder({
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
    this.toCore.on("data", (chunk: Buffer) => decoder.push(chunk));
    this.link = new CoreLink(
      {
        send: (message) => this.messages.push(message),
        onMessage: (listener) => {
          this.#tell = listener;
        },
        onDisconnect: (listener) => {
          this.#disconnect = listener;
        },
        disconnect: () => undefined,
        bytesOut: this.toCore,
        bytesIn: this.toApp,
      },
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
    this.#tell(message);
  }

  die(): void {
    this.#disconnect();
  }

  data(id: number, payload: Uint8Array | string): void {
    const bytes = Buffer.from(payload);
    this.toApp.write(Buffer.concat([encodeFrameHeader(id, bytes.length), bytes]));
  }

  end(id: number, how: number = FRAME_END): void {
    this.toApp.write(encodeFrameHeader(id, how));
  }

  ofType(type: DesktopLinkClientMessage["type"]): DesktopLinkClientMessage[] {
    return this.messages.filter((message) => message.type === type);
  }
}

/** Lets pipes and promises that need no time run dry. */
export async function settle(): Promise<void> {
  for (let turn = 0; turn < 20; turn += 1) await new Promise((resolve) => setImmediate(resolve));
}
