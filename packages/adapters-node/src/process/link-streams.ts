import type { IncomingBinaryStream, OutgoingBinaryStream } from "@fdash-app/application";
import {
  LINK_ABORT,
  LINK_CREDIT_STEP_BYTES,
  LINK_DATA,
  LINK_END,
  LINK_WINDOW_BYTES,
  MAX_LINK_DATA_BYTES,
} from "@fdash-app/contracts";
import { disconnected, type LinkOutput } from "./link-output.ts";

/** A stream this side sends: never more than its credit is unread at the receiver. */
export class OutgoingLinkStream implements OutgoingBinaryStream {
  readonly id: number;
  readonly #output: LinkOutput;
  readonly #onEnded: () => void;
  #credit = LINK_WINDOW_BYTES;
  #state: "open" | "ended" | "disconnected" = "open";
  #wake: (() => void) | undefined;

  constructor(id: number, output: LinkOutput, onEnded: () => void) {
    this.id = id;
    this.#output = output;
    this.#onEnded = onEnded;
  }

  async write(chunk: Uint8Array): Promise<void> {
    if (this.#state === "ended") throw new Error("Stream already ended");
    for (let offset = 0; offset < chunk.length; offset += MAX_LINK_DATA_BYTES) {
      const part = chunk.subarray(offset, offset + MAX_LINK_DATA_BYTES);
      while (this.#state === "open" && this.#credit < part.length) {
        await new Promise<void>((resolve) => {
          this.#wake = resolve;
        });
      }
      if (this.#state !== "open") throw disconnected();
      this.#credit -= part.length;
      await this.#output.frame(LINK_DATA, this.id, part);
    }
  }

  async end(): Promise<void> {
    await this.#finish(LINK_END);
  }

  abort(): void {
    this.#finish(LINK_ABORT).catch(() => undefined);
  }

  granted(bytes: number): void {
    this.#credit += bytes;
    this.#signal();
  }

  disconnect(): void {
    if (this.#state === "open") this.#state = "disconnected";
    this.#signal();
  }

  async #finish(kind: number): Promise<void> {
    if (this.#state === "ended") return;
    this.#state = "ended";
    this.#signal();
    this.#onEnded();
    await this.#output.frame(kind, this.id);
  }

  #signal(): void {
    const wake = this.#wake;
    this.#wake = undefined;
    wake?.();
  }
}

/** A stream the peer sends. What its reader took is granted again, also after it cancelled. */
export class IncomingLinkStream implements IncomingBinaryStream {
  readonly id: number;
  readonly #grant: (bytes: number) => void;
  readonly #chunks: Uint8Array[] = [];
  #unread = 0;
  /** Taken, but the peer was not told yet. */
  #ungranted = 0;
  #cancelled = false;
  #end: { readonly error?: Error } | undefined;
  #wake: (() => void) | undefined;

  constructor(id: number, grant: (bytes: number) => void) {
    this.id = id;
    this.#grant = grant;
  }

  /** False when the peer has no credit for the bytes. */
  push(chunk: Uint8Array): boolean {
    this.#unread += chunk.length;
    if (this.#unread + this.#ungranted > LINK_WINDOW_BYTES) return false;
    if (this.#cancelled) this.#taken(chunk.length);
    else this.#chunks.push(chunk);
    this.#signal();
    return true;
  }

  finish(error?: Error): void {
    if (this.#end !== undefined) return;
    this.#end = error === undefined ? {} : { error };
    this.#signal();
  }

  cancel(): void {
    this.#cancelled = true;
    this.#taken(this.#chunks.splice(0).reduce((sum, chunk) => sum + chunk.length, 0));
    this.#signal();
  }

  async *[Symbol.asyncIterator](): AsyncIterator<Uint8Array> {
    while (!this.#cancelled) {
      const chunk = this.#chunks.shift();
      if (chunk !== undefined) {
        this.#taken(chunk.length);
        yield chunk;
        continue;
      }
      if (this.#end !== undefined) {
        if (this.#end.error !== undefined) throw this.#end.error;
        return;
      }
      await new Promise<void>((resolve) => {
        this.#wake = resolve;
      });
    }
  }

  #taken(bytes: number): void {
    this.#unread -= bytes;
    this.#ungranted += bytes;
    if (this.#end !== undefined || this.#ungranted < LINK_CREDIT_STEP_BYTES) return;
    const granted = this.#ungranted;
    this.#ungranted = 0;
    this.#grant(granted);
  }

  #signal(): void {
    const wake = this.#wake;
    this.#wake = undefined;
    wake?.();
  }
}
