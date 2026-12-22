import type { JsonValue, PathSegment, VfsPath } from "@fdash-app/plugin-sdk/server";

/** A path as task input (plain JSON; the SDK's path types are interfaces without an index). */
export function pathJson(path: VfsPath): JsonValue {
  const segment = (part: PathSegment): JsonValue => ({ tag: part.tag, val: part.val });
  return {
    rootId: path.rootId,
    mounts: path.mounts.map((mount) => ({ source: mount.source.map(segment), providerId: mount.providerId })),
    segments: path.segments.map(segment),
  };
}

/**
 * A path's last name for display. A name that is not UTF-8 arrives as base64 bytes; its printable
 * ASCII is kept and every other byte is shown as `\xNN`.
 */
export function displayName(path: VfsPath): string {
  const last = path.segments.at(-1);
  if (last === undefined) return path.rootId;
  return segmentText(last);
}

function segmentText(segment: PathSegment): string {
  if (segment.tag === "text") return segment.val;
  let text = "";
  for (const byte of base64Bytes(segment.val)) {
    text +=
      byte >= 0x20 && byte < 0x7f && byte !== 0x5c
        ? String.fromCharCode(byte)
        : `\\x${byte.toString(16).padStart(2, "0")}`;
  }
  return text;
}

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

function base64Bytes(base64: string): number[] {
  const bytes: number[] = [];
  let buffer = 0;
  let bits = 0;
  for (const char of base64) {
    const value = ALPHABET.indexOf(char);
    if (value < 0) continue;
    buffer = (buffer << 6) | value;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((buffer >> bits) & 0xff);
    }
  }
  return bytes;
}
