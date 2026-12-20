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
