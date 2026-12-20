import { type EntryName, splitExtension } from "./entry-name.ts";

/** How a plan handles a target that already exists. */
export type ConflictPolicy = "ask" | "overwrite" | "skip" | "rename" | "overwriteIfNewer";

export const CONFLICT_POLICIES: readonly ConflictPolicy[] = [
  "ask",
  "overwrite",
  "skip",
  "rename",
  "overwriteIfNewer",
];

/** The user's answer to a conflict question when the policy is `ask`. */
export type ConflictResolution = "overwrite" | "skip" | "rename";

/**
 * Candidate name number `n` (n >= 2) for the `rename` policy: `name (2).ext`, `name (3).ext`, ...
 * The caller checks existence; this function is pure.
 */
export function numberedName(name: EntryName, n: number): EntryName {
  if (!Number.isInteger(n) || n < 2) {
    throw new RangeError(`numberedName expects an integer >= 2, got ${n}`);
  }
  const { stem, ext } = splitExtension(name);
  // Appending " (n)" to a valid name keeps it valid: no separator, NUL or dot-only name is created.
  return `${stem} (${n})${ext}` as EntryName;
}
