import type { FileAccess } from "@fdash-app/plugin-sdk/web";
import { PDFDataRangeTransport } from "pdfjs-dist";
import { type FetchBytes, FIRST_PART_BYTES, readPart } from "./pdf-parts.ts";

/**
 * pdf.js reads the document through the page, not from the URL itself, so every range goes
 * through the SDK's `fileAccess` and a URL that expired while the document is open (it lives an
 * hour) is renewed as on every other page. A part that cannot be read calls `onFailure` (pdf.js
 * has no way to hear of it and waits for the part) and is asked again by `retryFailed`.
 */
class FileRangeTransport extends PDFDataRangeTransport {
  readonly #read: (begin: number, end: number) => Promise<Uint8Array>;
  readonly #onFailure: (error: unknown) => void;
  readonly #failed: (readonly [number, number])[] = [];

  constructor(
    length: number,
    first: Uint8Array,
    read: (begin: number, end: number) => Promise<Uint8Array>,
    onFailure: (error: unknown) => void,
  ) {
    super(length, first);
    this.#read = read;
    this.#onFailure = onFailure;
  }

  override requestDataRange(begin: number, end: number): void {
    this.#read(begin, end).then(
      (bytes) => this.onDataRange(begin, bytes),
      (error: unknown) => {
        this.#failed.push([begin, end]);
        this.#onFailure(error);
      },
    );
  }

  /** Reads the parts that failed again (Retry). */
  retryFailed(): void {
    for (const [begin, end] of this.#failed.splice(0)) this.requestDataRange(begin, end);
  }
}

/** What `getDocument` reads: the whole document, or its length and a transport for its ranges. */
export type PdfInput =
  { readonly data: Uint8Array } | { readonly range: FileRangeTransport; readonly length: number };

/** Reads the document's first part; the rest comes in ranges as pdf.js asks for them. */
export async function pdfInput(
  access: FileAccess,
  onFailure: (error: unknown) => void,
  fetchBytes: FetchBytes = fetch,
): Promise<PdfInput> {
  const first = await readPart(access, 0, FIRST_PART_BYTES, fetchBytes);
  if (first.whole || first.total === undefined || first.total <= first.bytes.length)
    return { data: first.bytes };
  const read = async (begin: number, end: number) => (await readPart(access, begin, end, fetchBytes)).bytes;
  return {
    range: new FileRangeTransport(first.total, first.bytes, read, onFailure),
    length: first.total,
  };
}
