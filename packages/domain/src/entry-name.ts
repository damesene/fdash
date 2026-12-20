import type { Brand } from "./brand.ts";
import { type DomainError, domainError } from "./errors.ts";
import { err, ok, type Result } from "./result.ts";

/**
 * A single path segment (file or directory name), ADR-0004.
 *
 * - Names are Unicode when their bytes are valid UTF-8. Bytes that are not (possible on Linux) are
 *   kept reversibly: each such byte `0xNN` (always >= 0x80) is stored as the lone surrogate
 *   `U+DCNN` ("surrogate escape"). Valid UTF-8 never decodes to a lone surrogate, so the mapping is
 *   unambiguous, and every file can be shown, opened, copied and renamed. Use {@link entryNameToBytes}
 *   and {@link entryNameFromBytes} at the storage boundary.
 * - Never Unicode-normalised; compared exactly (case folding only by root capability, `pathKey`).
 * - Validation is generic: empty, `.`, `..`, NUL and other lone surrogates are rejected. `/`, `\\`
 *   and `:` are allowed here because paths are structured (segments, never joined text); a provider
 *   rejects names its platform cannot store (`/` on POSIX, reserved names on Windows) with
 *   `INVALID_NAME`.
 */
export type EntryName = Brand<string, "EntryName">;

export function parseEntryName(value: string): Result<EntryName, DomainError> {
  const reason = invalidNameReason(value);
  return reason === undefined
    ? ok(value as EntryName)
    : err(domainError("INVALID_NAME", reason, { name: displayName(value) }));
}

function invalidNameReason(value: string): string | undefined {
  if (value.length === 0) {
    return "Name must not be empty";
  }
  if (value === "." || value === "..") {
    return "Name must not be '.' or '..'";
  }
  if (value.includes("\u0000")) {
    return "Name must not contain NUL";
  }
  let escaped = false;
  for (let index = 0; index < value.length; index += 1) {
    const unit = value.charCodeAt(index);
    if (unit >= 0xd800 && unit <= 0xdbff) {
      const next = value.charCodeAt(index + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        index += 1;
        continue;
      }
      return "Name contains an unpaired surrogate";
    }
    if (unit >= 0xdc00 && unit <= 0xdfff) {
      if (unit < 0xdc80 || unit > 0xdcff) {
        return "Name contains an unpaired surrogate";
      }
      escaped = true;
    }
  }
  // Escaped bytes must be the canonical form: they never spell a valid UTF-8 sequence.
  if (escaped && decodeUtf8Escaped(entryNameToBytes(value as EntryName)) !== value) {
    return "Name escapes bytes that form valid UTF-8";
  }
  return undefined;
}

/** True when the name holds bytes that are not valid UTF-8 (escaped). */
export function hasEscapedBytes(name: EntryName): boolean {
  return ESCAPED.test(withoutPairs(name));
}

const ESCAPED = /[\uDC80-\uDCFF]/;

function withoutPairs(text: string): string {
  return text.replace(/[\uD800-\uDBFF][\uDC00-\uDFFF]/g, "");
}

/** The name's bytes as stored on disk: UTF-8, escaped bytes restored. */
export function entryNameToBytes(name: EntryName): Uint8Array {
  const bytes: number[] = [];
  for (let index = 0; index < name.length; index += 1) {
    const unit = name.charCodeAt(index);
    if (unit >= 0xd800 && unit <= 0xdbff) {
      const low = name.charCodeAt(index + 1);
      const codePoint = 0x10000 + ((unit - 0xd800) << 10) + (low - 0xdc00);
      bytes.push(
        0xf0 | (codePoint >> 18),
        0x80 | ((codePoint >> 12) & 0x3f),
        0x80 | ((codePoint >> 6) & 0x3f),
        0x80 | (codePoint & 0x3f),
      );
      index += 1;
    } else if (unit >= 0xdc80 && unit <= 0xdcff) {
      bytes.push(unit - 0xdc00);
    } else if (unit < 0x80) {
      bytes.push(unit);
    } else if (unit < 0x800) {
      bytes.push(0xc0 | (unit >> 6), 0x80 | (unit & 0x3f));
    } else {
      bytes.push(0xe0 | (unit >> 12), 0x80 | ((unit >> 6) & 0x3f), 0x80 | (unit & 0x3f));
    }
  }
  return Uint8Array.from(bytes);
}

/**
 * Decodes a name read from disk. Strict UTF-8 (no overlong forms, no encoded surrogates, nothing
 * above U+10FFFF); every byte of an invalid sequence is escaped. Fails only for names no file can
 * have (empty, `.`, `..`, NUL).
 */
export function entryNameFromBytes(bytes: Uint8Array): Result<EntryName, DomainError> {
  return parseEntryName(decodeUtf8Escaped(bytes));
}

function decodeUtf8Escaped(bytes: Uint8Array): string {
  let text = "";
  let index = 0;
  while (index < bytes.length) {
    const length = validSequenceLength(bytes, index);
    if (length === 0) {
      text += String.fromCharCode(0xdc00 + (bytes[index] ?? 0));
      index += 1;
      continue;
    }
    const first = bytes[index] ?? 0;
    let codePoint = length === 1 ? first : first & (0xff >> (length + 1));
    for (let offset = 1; offset < length; offset += 1) {
      codePoint = (codePoint << 6) | ((bytes[index + offset] ?? 0) & 0x3f);
    }
    text += String.fromCodePoint(codePoint);
    index += length;
  }
  return text;
}

function validSequenceLength(bytes: Uint8Array, index: number): number {
  const b0 = bytes[index] ?? 0;
  const cont = (offset: number, low = 0x80, high = 0xbf): boolean => {
    const value = bytes[index + offset];
    return value !== undefined && value >= low && value <= high;
  };
  if (b0 < 0x80) return 1;
  if (b0 >= 0xc2 && b0 <= 0xdf) return cont(1) ? 2 : 0;
  if (b0 === 0xe0) return cont(1, 0xa0) && cont(2) ? 3 : 0;
  if ((b0 >= 0xe1 && b0 <= 0xec) || b0 === 0xee || b0 === 0xef) return cont(1) && cont(2) ? 3 : 0;
  if (b0 === 0xed) return cont(1, 0x80, 0x9f) && cont(2) ? 3 : 0;
  if (b0 === 0xf0) return cont(1, 0x90) && cont(2) && cont(3) ? 4 : 0;
  if (b0 >= 0xf1 && b0 <= 0xf3) return cont(1) && cont(2) && cont(3) ? 4 : 0;
  if (b0 === 0xf4) return cont(1, 0x80, 0x8f) && cont(2) && cont(3) ? 4 : 0;
  return 0;
}

/**
 * A readable rendering for messages, titles and logs, always well-formed Unicode: escaped bytes
 * become `\xNN`; any other lone surrogate (only possible in unchecked input) becomes `\uXXXX`.
 */
export function displayName(name: string): string {
  return name.replace(/[\uD800-\uDBFF][\uDC00-\uDFFF]|[\uD800-\uDFFF]/g, (match) => {
    if (match.length === 2) return match;
    const code = match.charCodeAt(0);
    return code >= 0xdc80 && code <= 0xdcff
      ? `\\x${(code - 0xdc00).toString(16).toUpperCase().padStart(2, "0")}`
      : `\\u${code.toString(16).toUpperCase()}`;
  });
}

/** Hidden means "name starts with a dot" in v1. */
export function isHiddenName(name: EntryName): boolean {
  return name.startsWith(".");
}

/** Splits `movie.final.mkv` into `movie.final` and `.mkv`. Dotfiles have no extension. */
export function splitExtension(name: EntryName): { readonly stem: string; readonly ext: string } {
  const index = name.lastIndexOf(".");
  if (index <= 0) {
    return { stem: name, ext: "" };
  }
  return { stem: name.slice(0, index), ext: name.slice(index) };
}
