/**
 * Turning the bytes of a file into text, part by part (the viewer reads large files in ranges):
 * UTF-8 while the bytes are valid UTF-8, else Windows-1252 for the whole file, which decodes any
 * byte; control characters other than tab and line breaks are shown as their Unicode pictures, so
 * a binary file shows as harmless text instead of breaking the page.
 */

/** How much the viewer reads at a time. */
export const CHUNK_BYTES = 256 * 1024;

export type TextEncoding = "utf-8" | "windows-1252";

/** What the bytes read so far look like. */
export interface DecodedText {
  /** The text of all parts so far when `reset`, else of the new part only. */
  readonly text: string;
  /** The encoding changed: the text replaces everything shown so far. */
  readonly reset: boolean;
  readonly encoding: TextEncoding;
  /** The file looks binary (NUL bytes or mostly control characters at its start). */
  readonly binary: boolean;
}

/** Whether a UTF-16 code is a C0 control other than tab, line feed and carriage return, or DEL. */
function isShownControl(code: number): boolean {
  return (code < 0x20 && code !== 0x09 && code !== 0x0a && code !== 0x0d) || code === 0x7f;
}

/** Control characters as their pictures (`U+2400` + code, `U+2421` for DEL). */
export function showControls(text: string): string {
  let shown = "";
  let from = 0;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    if (!isShownControl(code)) continue;
    shown += text.slice(from, index) + String.fromCharCode(code === 0x7f ? 0x2421 : 0x2400 + code);
    from = index + 1;
  }
  return from === 0 ? text : shown + text.slice(from);
}

/** Whether the start of a file is binary: a NUL byte, or more than one in ten bytes a control. */
export function looksBinary(start: Uint8Array): boolean {
  let controls = 0;
  for (const byte of start) {
    if (byte === 0) return true;
    if ((byte < 0x09 || (byte > 0x0d && byte < 0x20)) && byte !== 0x1b) controls += 1;
  }
  return start.length > 0 && controls * 10 > start.length;
}

/** Decodes a file part by part, in order. */
export class TextDecoding {
  readonly #parts: Uint8Array[] = [];
  #encoding: TextEncoding = "utf-8";
  #utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: false });
  #binary: boolean | undefined;

  get encoding(): TextEncoding {
    return this.#encoding;
  }

  /** The next part of the file; `last` when nothing follows it. */
  push(part: Uint8Array, last: boolean): DecodedText {
    this.#binary ??= looksBinary(part.subarray(0, 8192));
    this.#parts.push(part);
    const binary = this.#binary;
    if (this.#encoding === "utf-8" && !binary) {
      try {
        const text = this.#utf8.decode(part, { stream: !last });
        return { text: showControls(text), reset: false, encoding: "utf-8", binary };
      } catch {
        // Not UTF-8: everything read so far is shown again as Windows-1252.
      }
    }
    const switched = this.#encoding === "utf-8";
    this.#encoding = "windows-1252";
    const legacy = new TextDecoder("windows-1252");
    const parts = switched ? this.#parts : [part];
    const text = parts.map((bytes) => legacy.decode(bytes)).join("");
    return { text: showControls(text), reset: switched, encoding: "windows-1252", binary };
  }
}

/** The total size from a `Content-Range` header (`bytes 0-99/1234`); `undefined` when unknown. */
export function totalOf(contentRange: string | null): number | undefined {
  const match = /^bytes (?:\d+-\d+|\*)\/(\d+)$/.exec(contentRange ?? "");
  return match?.[1] === undefined ? undefined : Number(match[1]);
}
