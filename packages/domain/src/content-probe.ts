/**
 * The content probe (ADR-0034, amendment "content probe"): declarative rules of file types,
 * evaluated by the core on the first bytes of a file, for names whose extension is missing or
 * claimed by several types (`.ts`: MPEG transport stream or TypeScript). No plugin code runs.
 */

/** How many bytes of a file the probe reads at most. */
export const CONTENT_PROBE_BYTES = 8192;

/** Bytes expected at an offset. */
export interface MagicBytes {
  readonly offset: number;
  readonly bytes: Uint8Array;
}

/**
 * One rule of a file type: `magic` (every part must match) or `text` (the core's text test), with
 * a priority that settles overlapping rules before the length of the match does.
 */
export type ContentRule =
  | { readonly kind: "magic"; readonly magic: readonly MagicBytes[]; readonly priority: number }
  | { readonly kind: "text"; readonly priority: number };

/** A type the probe may answer, with its rules, in the order that breaks remaining ties. */
export interface ContentCandidate<T> {
  readonly id: T;
  readonly rules: readonly ContentRule[];
}

/** Share of control characters above which bytes are not text (`file` and `git` use similar tests). */
const MAX_CONTROL_SHARE = 0.01;

/**
 * Whether the first bytes of a file look like text: no NUL byte, almost no control characters
 * (tab, line breaks, form feed and escape allowed), and valid UTF-8 or else a single-byte encoding
 * (Latin-1, Windows-1252), as `git` and `file` decide. A sequence cut at the end of the bytes read
 * still counts as UTF-8. Empty content is text.
 */
export function looksLikeText(head: Uint8Array): boolean {
  let controls = 0;
  for (const byte of head) {
    if (byte === 0) return false;
    if ((byte < 0x20 && !ALLOWED_CONTROLS.has(byte)) || byte === 0x7f) controls += 1;
  }
  return controls <= Math.max(1, head.length * MAX_CONTROL_SHARE);
}

const ALLOWED_CONTROLS = new Set([0x09, 0x0a, 0x0b, 0x0c, 0x0d, 0x1b]);

/** The bytes a matching rule covered (0 for text), or `undefined` when it does not match. */
function ruleMatch(rule: ContentRule, head: Uint8Array, isText: () => boolean): number | undefined {
  if (rule.kind === "text") return isText() ? 0 : undefined;
  let length = 0;
  for (const part of rule.magic) {
    if (part.offset + part.bytes.length > head.length) return undefined;
    for (let index = 0; index < part.bytes.length; index += 1) {
      if (head[part.offset + index] !== part.bytes[index]) return undefined;
    }
    length += part.bytes.length;
  }
  return length;
}

/**
 * The candidate whose rule matches `head` best: the highest priority, then the longest match, then
 * the earlier candidate. `undefined` when no rule matches (the extension decides then).
 */
export function probeContent<T>(head: Uint8Array, candidates: readonly ContentCandidate<T>[]): T | undefined {
  let text: boolean | undefined;
  const isText = () => {
    text ??= looksLikeText(head.subarray(0, CONTENT_PROBE_BYTES));
    return text;
  };
  let best: { readonly id: T; readonly priority: number; readonly length: number } | undefined;
  for (const candidate of candidates) {
    for (const rule of candidate.rules) {
      const length = ruleMatch(rule, head, isText);
      if (length === undefined) continue;
      if (
        best === undefined ||
        rule.priority > best.priority ||
        (rule.priority === best.priority && length > best.length)
      ) {
        best = { id: candidate.id, priority: rule.priority, length };
      }
    }
  }
  return best?.id;
}

/** Lower-case hex (`474000`) as bytes; the manifest schema guarantees the form. */
export function hexBytes(hex: string): Uint8Array {
  const bytes = new Uint8Array(hex.length / 2);
  for (let index = 0; index < bytes.length; index += 1) {
    bytes[index] = Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16);
  }
  return bytes;
}
