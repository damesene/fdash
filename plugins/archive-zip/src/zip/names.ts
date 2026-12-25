import type { PathSegment } from "@fdash-app/plugin-sdk/server";
import { decodeBase64, encodeBase64 } from "./base64.ts";
import { decodeCp437 } from "./cp437.ts";
import { Crc32 } from "./crc32.ts";
import { decodeUtf8, encodeUtf8 } from "./utf8.ts";

/** General purpose flag bit 11: the name and comment are UTF-8. */
export const FLAG_UTF8 = 0x0800;
const SLASH = 0x2f;
/** The deepest path and the longest name in it that are taken; fdash knows no longer names. */
const MAX_SEGMENTS = 1000;
const MAX_SEGMENT_BYTES = 4096;

/** An entry name split into path segments. */
export interface DecodedName {
  readonly segments: readonly PathSegment[];
  /** The name ends with `/`. */
  readonly isDirectory: boolean;
  /** Absolute, drive-relative, empty, too long, too deep, or containing `..` or NUL: never extract it. */
  readonly unsafe: boolean;
}

/** The Info-ZIP Unicode Path extra field (0x7075): a UTF-8 name and the CRC-32 of the raw name. */
export interface UnicodePath {
  readonly nameCrc32: number;
  readonly name: Uint8Array;
}

type Encoding = "utf8" | "cp437";

/**
 * Decodes a raw entry name (brief rules for zip names): UTF-8 when flag bit 11 is set, else the
 * Unicode Path extra field when its CRC matches, else ASCII or valid UTF-8 as UTF-8, else IBM437.
 * A segment that is not valid UTF-8 keeps its raw bytes as a `bytes` segment.
 */
export function decodeEntryName(raw: Uint8Array, flags: number, unicodePath?: UnicodePath): DecodedName {
  let bytes = raw;
  let encoding: Encoding;
  if ((flags & FLAG_UTF8) !== 0) encoding = "utf8";
  else if (
    unicodePath !== undefined &&
    crcOf(raw) === unicodePath.nameCrc32 &&
    decodeUtf8(unicodePath.name) !== undefined
  ) {
    bytes = unicodePath.name;
    encoding = "utf8";
  } else if (decodeUtf8(raw) !== undefined) encoding = "utf8";
  else encoding = "cp437";

  const parts = splitOnSlash(bytes);
  const isDirectory = bytes.length > 0 && bytes[bytes.length - 1] === SLASH;
  let unsafe = bytes[0] === SLASH || bytes.includes(0);
  const segments: PathSegment[] = [];
  for (const part of parts) {
    const segment = decodeSegment(part, encoding);
    if (segment.tag === "text" && (segment.val === "" || segment.val === ".")) continue;
    if ((segment.tag === "text" && segment.val === "..") || part.length > MAX_SEGMENT_BYTES) unsafe = true;
    segments.push(segment);
  }
  if (segments.length > MAX_SEGMENTS) unsafe = true;
  const first = segments[0];
  if (first === undefined || (first.tag === "text" && /^[A-Za-z]:/.test(first.val))) unsafe = true;
  return { segments, isDirectory, unsafe };
}

/** The raw name bytes to write for `segments` (UTF-8 text, `bytes` segments verbatim). */
export function encodeEntryName(segments: readonly PathSegment[], isDirectory: boolean): Uint8Array {
  const parts: Uint8Array[] = [];
  for (const segment of segments) {
    const bytes = segment.tag === "text" ? encodeUtf8(segment.val) : decodeBase64(segment.val);
    if (bytes === undefined) throw new Error("A bytes path segment is not valid base64");
    if (bytes.length === 0 || bytes.includes(SLASH) || bytes.includes(0) || isDotName(bytes))
      throw new Error("A path segment is empty, '.', '..' or contains '/' or NUL");
    parts.push(bytes);
  }
  let total = isDirectory ? parts.length : Math.max(0, parts.length - 1);
  for (const part of parts) total += part.length;
  const out = new Uint8Array(total);
  let offset = 0;
  parts.forEach((part, index) => {
    out.set(part, offset);
    offset += part.length;
    if (index < parts.length - 1 || isDirectory) out[offset++] = SLASH;
  });
  return out;
}

function decodeSegment(bytes: Uint8Array, encoding: Encoding): PathSegment {
  if (encoding === "cp437") return { tag: "text", val: decodeCp437(bytes) };
  const text = decodeUtf8(bytes);
  return text === undefined ? { tag: "bytes", val: encodeBase64(bytes) } : { tag: "text", val: text };
}

function splitOnSlash(bytes: Uint8Array): Uint8Array[] {
  const parts: Uint8Array[] = [];
  let start = 0;
  for (let i = 0; i <= bytes.length; i++) {
    if (i === bytes.length || bytes[i] === SLASH) {
      parts.push(bytes.subarray(start, i));
      start = i + 1;
    }
  }
  return parts;
}

function isDotName(bytes: Uint8Array): boolean {
  return bytes.every((byte) => byte === 0x2e) && bytes.length <= 2;
}

function crcOf(bytes: Uint8Array): number {
  const crc = new Crc32();
  crc.update(bytes);
  return crc.digest();
}
