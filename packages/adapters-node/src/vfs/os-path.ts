import { randomBytes } from "node:crypto";
import { sep } from "node:path";

/**
 * OS paths as `Buffer`s, so names that are not valid UTF-8 survive (ADR-0004). Only the local
 * adapters build them, from a root's real path and names' original bytes.
 */
export const SEPARATOR = Buffer.from(sep);

export function joinOs(dir: Buffer, name: Buffer): Buffer {
  return dir.at(-1) === SEPARATOR[0] ? Buffer.concat([dir, name]) : Buffer.concat([dir, SEPARATOR, name]);
}

/** Whether `real` is `root` or lies below it. */
export function isInside(real: Buffer, root: Buffer): boolean {
  if (real.equals(root)) return true;
  const prefix = root.at(-1) === SEPARATOR[0] ? root : Buffer.concat([root, SEPARATOR]);
  return real.length > prefix.length && real.subarray(0, prefix.length).equals(prefix);
}

/** The non-empty parts of an OS path. */
export function splitOs(buffer: Buffer): Buffer[] {
  const parts: Buffer[] = [];
  let start = 0;
  for (;;) {
    const index = buffer.indexOf(SEPARATOR, start);
    if (index === -1) {
      if (start < buffer.length) parts.push(buffer.subarray(start));
      return parts;
    }
    if (index > start) parts.push(buffer.subarray(start, index));
    start = index + SEPARATOR.length;
  }
}

/** A fresh, unlikely name next to the items of `dir`, for content that is renamed into place. */
export function temporarySibling(dir: Buffer): Buffer {
  return joinOs(dir, Buffer.from(`.fdash-tmp-${randomBytes(8).toString("hex")}`));
}

/**
 * The relative OS path from the directory with the parts `from` to the item with the parts `to`
 * (both below one base): `..` up to their common ancestor, then down; `.` when they are equal.
 */
export function relativeOs(from: readonly Buffer[], to: readonly Buffer[]): Buffer {
  let common = 0;
  while (common < from.length && common < to.length && from[common]?.equals(to[common] ?? Buffer.alloc(0))) {
    common += 1;
  }
  const parts = [...from.slice(common).map(() => Buffer.from("..")), ...to.slice(common)];
  return parts.length === 0
    ? Buffer.from(".")
    : Buffer.concat(parts.flatMap((part, index) => (index === 0 ? [part] : [SEPARATOR, part])));
}
