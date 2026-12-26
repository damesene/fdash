/**
 * How the bytes of a file are read as text. The browser decodes; here it is decided how, and where characters begin, so that a
 * file can be read from any place.
 */

import type { TextEncoding } from "@fdash-app/plugin-sdk/web";

export type { TextEncoding };

/** What the page calls them. */
export const ENCODING_NAMES: Readonly<Record<TextEncoding, string>> = {
  "utf-8": "UTF-8",
  "windows-1252": "Windows-1252",
  "utf-16le": "UTF-16 LE",
  "utf-16be": "UTF-16 BE",
};

/** The encoding a byte order mark at the start of a file names, and how many bytes the mark has. */
export function byteOrderMark(
  start: Uint8Array,
): { readonly encoding: TextEncoding; readonly bytes: number } | undefined {
  const [first, second, third] = start;
  if (first === 0xef && second === 0xbb && third === 0xbf) return { encoding: "utf-8", bytes: 3 };
  if (first === 0xff && second === 0xfe) return { encoding: "utf-16le", bytes: 2 };
  if (first === 0xfe && second === 0xff) return { encoding: "utf-16be", bytes: 2 };
  return undefined;
}

/** A file that is known whole: UTF-8 when all of it is, else Windows-1252, which reads any byte. */
export function encodingOfWhole(bytes: Uint8Array): TextEncoding {
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return "utf-8";
  } catch {
    return "windows-1252";
  }
}

/**
 * What a part of a file without a mark says of the encoding, by its bytes over 127: UTF-8 when more characters than broken bytes.
 * `undefined` when it has none, so that either is right. The part may begin and end inside of a character.
 */
export function encodingOfPart(bytes: Uint8Array): TextEncoding | undefined {
  let [characters, broken] = [0, 0];
  for (let at = continuationBytes(bytes); at < bytes.length; ) {
    const step = utf8Step(bytes, at);
    if (step.bytes === 1 && (bytes[at] ?? 0) < 0x80) {
      at += 1;
      continue;
    }
    if (step.isCut) break;
    if (step.isWhole) characters += 1;
    else broken += 1;
    at += step.bytes;
  }
  if (characters + broken === 0) return undefined;
  return characters > broken ? "utf-8" : "windows-1252";
}

/** Bytes of a file as text; a byte order mark stays, broken characters become U+FFFD. */
export function decode(bytes: Uint8Array, encoding: TextEncoding): string {
  // `ignoreBOM` means that the mark is not taken away.
  return new TextDecoder(encoding, { ignoreBOM: true }).decode(bytes);
}

/**
 * The place at or before `at`, a place in `bytes`, where a character begins. `bytes` has to begin at an even byte of the file
 * for UTF-16.
 */
export function characterStart(bytes: Uint8Array, at: number, encoding: TextEncoding): number {
  if (encoding === "windows-1252" || at <= 0 || at >= bytes.length)
    return Math.max(0, Math.min(at, bytes.length));
  if (encoding === "utf-8") {
    let start = at;
    while (start > 0 && at - start < 3 && isContinuation(bytes[start])) start -= 1;
    const { bytes: length, isWhole } = utf8Step(bytes, start);
    return isWhole && start + length > at ? start : at;
  }
  const even = at - (at % 2);
  const isSecondHalf =
    even >= 2 && isHalf(bytes, even, encoding, 0xdc) && isHalf(bytes, even - 2, encoding, 0xd8);
  return isSecondHalf ? even - 2 : even;
}

/** How many bytes the first `units` UTF-16 units of the text of `bytes` take. */
export function bytesOfUnits(bytes: Uint8Array, units: number, encoding: TextEncoding): number {
  if (encoding === "windows-1252") return Math.min(units, bytes.length);
  if (encoding !== "utf-8") return Math.min(units * 2, bytes.length);
  let [at, passed] = [0, 0];
  while (at < bytes.length && passed < units) {
    const step = utf8Step(bytes, at);
    passed += step.isWhole && step.bytes === 4 ? 2 : 1;
    at += step.bytes;
  }
  return at;
}

/** How many UTF-16 units the text of the first `length` bytes has. */
export function unitsOfBytes(bytes: Uint8Array, length: number, encoding: TextEncoding): number {
  return decode(bytes.subarray(0, length), encoding).length;
}

/** The bytes a line feed has. */
export function lineFeed(encoding: TextEncoding): readonly number[] {
  if (encoding === "utf-16le") return [0x0a, 0x00];
  if (encoding === "utf-16be") return [0x00, 0x0a];
  return [0x0a];
}

function isHalf(bytes: Uint8Array, at: number, encoding: TextEncoding, first: number): boolean {
  const high = bytes[encoding === "utf-16le" ? at + 1 : at] ?? 0;
  return (high & 0xfc) === first;
}

const isContinuation = (byte: number | undefined) => byte !== undefined && (byte & 0xc0) === 0x80;

/** How many bytes at the start belong to a character that begins before them. */
function continuationBytes(bytes: Uint8Array): number {
  let count = 0;
  while (count < 3 && isContinuation(bytes[count])) count += 1;
  return count;
}

interface Utf8Step {
  readonly bytes: number;
  /** A character; otherwise bytes that a decoder shows as one U+FFFD. */
  readonly isWhole: boolean;
  /** It may be a character, but the bytes end in it. */
  readonly isCut: boolean;
}

/** The character at `at`, or the broken bytes there, as the Encoding Standard takes them together. */
function utf8Step(bytes: Uint8Array, at: number): Utf8Step {
  const lead = bytes[at] ?? 0;
  if (lead < 0x80) return { bytes: 1, isWhole: true, isCut: false };
  const length = lead >= 0xf0 ? 4 : lead >= 0xe0 ? 3 : 2;
  if (lead < 0xc2 || lead > 0xf4) return { bytes: 1, isWhole: false, isCut: false };
  // No long forms, no halves of pairs, nothing over U+10FFFF.
  const low = lead === 0xe0 ? 0xa0 : lead === 0xf0 ? 0x90 : 0x80;
  const high = lead === 0xed ? 0x9f : lead === 0xf4 ? 0x8f : 0xbf;
  for (let more = 1; more < length; more += 1) {
    const byte = bytes[at + more];
    if (byte === undefined) return { bytes: more, isWhole: false, isCut: true };
    const fits = more === 1 ? byte >= low && byte <= high : isContinuation(byte);
    if (!fits) return { bytes: more, isWhole: false, isCut: false };
  }
  return { bytes: length, isWhole: true, isCut: false };
}
