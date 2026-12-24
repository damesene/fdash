import type { Entry, EntryKind } from "./entry.ts";
import type { JobStep, StepRef } from "./job-step.ts";
import type { VfsPath } from "./vfs-path.ts";

/** What an item looked like at one moment, enough to recognise it later at another path. */
export interface ItemMark {
  readonly kind: EntryKind;
  readonly size?: number;
  readonly mtimeMs: number;
  /** `Entry.identity`: a renamed item keeps it, a copy never has it, a later item may get it. */
  readonly identity?: string;
  /** `Entry.born`, where it is known. */
  readonly born?: string;
  /** `Entry.bornUncertain`. */
  readonly bornUncertain?: true;
}

/**
 * What a job recorded durably before it began a step, so a resumed job can tell a step it did from
 * one it did not (brief 7.4). Without it, a source that is gone and a target that exists would only
 * be a guess.
 */
export interface StepIntent {
  /** The item the step takes to its target. */
  readonly source: ItemMark;
  /**
   * The target held an item of the source's kind, size and time before the step, so finding one
   * there later proves nothing.
   */
  readonly lookalike?: true;
  /**
   * Everything of a moved folder is at the target and recorded; only its emptied source was left to
   * remove.
   */
  readonly emptied?: true;
  /**
   * The copy of a moved file is at the target and on disk, only the source was left to remove: what
   * looks like the source there is the copy, also when the target held a `lookalike` before. Recorded
   * only for a `lookalike` or a `weak` intent.
   */
  readonly copied?: true;
  /**
   * An equal file number and creation time do not prove the source: once it has gone, a new file under
   * its name may have both (`mayRepeat`). Judged when the intent is made.
   */
  readonly weak?: true;
}

/** A step about to begin: recorded before anything changes, replaced when the step ends. */
export interface IntendedStep {
  readonly operationIndex: number;
  readonly ref: StepRef;
  readonly source: VfsPath;
  /** Where the item goes, after names and conflicts were decided. */
  readonly target: VfsPath;
  readonly intent: StepIntent;
}

/**
 * What earlier attempts of a job recorded about one step. Of a step that is done: `target`, where its
 * result went (a delete has none), and `intent`, only when the step had no source item its result
 * could be compared with (an output of a plugin, a written file).
 */
export type RecordedOutcome =
  | { readonly status: "done"; readonly target?: VfsPath; readonly intent?: StepIntent }
  | { readonly status: "skipped" }
  | { readonly status: "started"; readonly target: VfsPath; readonly intent: StepIntent };

export type RecordedStep = { readonly ref: StepRef } & RecordedOutcome;

/**
 * What stays recorded of a step that ended, `begun` as it was recorded before; `undefined` when
 * nothing does. A failed step counts as begun, because it may have changed something.
 */
export function endedOutcome(step: JobStep, begun: StepIntent | undefined): RecordedOutcome | undefined {
  const { status, source, target } = step;
  if (status === "skipped") return { status };
  if (status === "failed") {
    return begun === undefined || target === undefined
      ? undefined
      : { status: "started", target, intent: begun };
  }
  return {
    status,
    ...(target === undefined ? {} : { target }),
    ...(source !== undefined || begun === undefined ? {} : { intent: begun }),
  };
}

/**
 * Modification times are equal within this: FAT keeps two seconds, and setting a time through
 * seconds as a floating point number can lose a millisecond.
 */
const TIME_TOLERANCE_MS = 2_000;

export function itemMark(entry: Entry): ItemMark {
  return {
    kind: entry.kind,
    ...(entry.size === undefined ? {} : { size: entry.size }),
    mtimeMs: entry.mtimeMs,
    ...(entry.identity === undefined ? {} : { identity: entry.identity }),
    ...(entry.born === undefined ? {} : { born: entry.born }),
    ...(entry.bornUncertain === undefined ? {} : { bornUncertain: entry.bornUncertain }),
  };
}

/** The intent, made at `now`, to take `source` to a target where `replaced` stands (`undefined`: nothing). */
export function stepIntent(source: Entry, replaced: Entry | undefined, now: number): StepIntent {
  const mark = itemMark(source);
  return {
    source: mark,
    ...(replaced !== undefined && looksLike(mark, replaced) ? { lookalike: true } : {}),
    ...(mayRepeat(source.born, now) ? { weak: true } : {}),
  };
}

const NS_PER_MS = 1_000_000n;
/** An item created longer ago than this got its time in an earlier step of any filesystem's clock. */
const FRESH_MS = 2_000;
/** The precision of creation times on FAT and exFAT. */
const COARSE_NS = 10n * NS_PER_MS;

/**
 * Whether a new item may get the creation time `born` of one that goes away after `now`:
 * - it was created just now (or in the future, by a wrong clock), so both may fall into one step of the
 *   filesystem's clock;
 * - it is a whole number of 10 ms, as every one on FAT and exFAT is. There Windows gives a new file the
 *   creation time of the one that had its name up to 15 s before, and FAT numbers files by their place
 *   in the folder. Elsewhere a time is that round only by chance or because a program set it.
 */
function mayRepeat(born: string | undefined, now: number): boolean {
  if (born === undefined) return false;
  if (!/^\d+$/.test(born)) return true;
  return isCoarse(born) || BigInt(born) > BigInt(Math.floor(now) - FRESH_MS) * NS_PER_MS;
}

function isCoarse(born: string): boolean {
  return /^\d+$/.test(born) && BigInt(born) % COARSE_NS === 0n;
}

/**
 * Whether the item at the source's path may be another one although its number and creation time are
 * those of the marked item: the mark is `weak`, and the marked item may have gone to `target`. That is
 * so when its copy was recorded as made, or when it may have been renamed on FAT: a rename changes the
 * number there and keeps the creation time. Elsewhere it keeps the number too (`wasRenamed`), and an
 * equal creation time only shows that both items were made in one step of the clock. Ask it only of a
 * source that no longer is as it was marked, or of one whose contents differ from what is at the target.
 */
export function mayHaveGone(intent: StepIntent, target: Entry): boolean {
  if (intent.weak !== true) return false;
  if (intent.copied === true) return true;
  const { born } = intent.source;
  return born !== undefined && isCoarse(born) && target.born === born;
}

/**
 * Whether the item at the step's target (`undefined`: nothing) is the one the step was about to
 * put there. `source` is what the source's path holds now. The source itself at the target proves a
 * rename once it has left its path; while it is still there, the target is another hard link of the
 * same file.
 *
 * Kind, size and time alone are a likeness, which a file of the user's can have too: while the source
 * is there, compare the contents before removing it or leaving the step out.
 */
export function stepLanded(
  intent: StepIntent,
  target: Entry | undefined,
  source: Entry | undefined,
): boolean {
  if (target === undefined) return false;
  if (intent.emptied === true) return source === undefined && target.kind === "directory";
  if (wasRenamed(intent, target, source)) return true;
  if (hasReusedNumber(intent.source, target)) return false;
  return (intent.lookalike !== true || intent.copied === true) && looksLike(intent.source, target);
}

/**
 * Whether the item itself is at the target. A later step may have put another item under the name
 * the source had: that one must not be taken for the source and moved over it. An equal identity
 * alone proves nothing, because a filesystem gives the number of a deleted file to a new one: the
 * creation time has to be equal too or, where it is not known, everything else an unchanged item
 * keeps.
 */
export function wasRenamed(intent: StepIntent, target: Entry, source: Entry | undefined): boolean {
  const { identity } = intent.source;
  if (identity === undefined || identity !== target.identity) return false;
  const left = source === undefined || (source.identity !== undefined && source.identity !== identity);
  if (!left) return false;
  const born = compareBorn(intent.source, target);
  return born === "same" || (born !== "other" && isUnchanged(intent.source, target));
}

/**
 * Whether a file or link still looks like the item it was copied from: kind, size and time, for a
 * link its target. An edit that keeps the size and the time does not show.
 */
export function looksCopied(source: Entry, copy: Entry): boolean {
  const target = source.symlink?.target;
  if (source.kind === "symlink" && copy.kind === "symlink") {
    return target === undefined || copy.symlink?.target?.equals(target) === true;
  }
  return looksLike(itemMark(source), copy);
}

/**
 * The creation times of the marked item and `entry`, both of one filesystem. A single certain one shows
 * that it keeps creation times, so the other is one too, uncertain or not. `unsure`: they differ, but
 * may both be change times, and then the same item changed. `unknown`: one is missing.
 */
function compareBorn(mark: ItemMark, entry: Entry): "same" | "other" | "unsure" | "unknown" {
  if (mark.born === undefined || entry.born === undefined) return "unknown";
  if (mark.born === entry.born) return "same";
  return mark.bornUncertain === true && entry.bornUncertain === true ? "unsure" : "other";
}

function hasOtherNumber({ identity }: ItemMark, entry: Entry): boolean {
  return identity !== undefined && entry.identity !== undefined && identity !== entry.identity;
}

/**
 * Whether `entry` is certainly the marked item, changed or not. Ask this, not whether it is another
 * one, before something is given up for it: a filesystem gives the number of a deleted file to the
 * next one.
 */
export function isMarkedItem(mark: ItemMark, entry: Entry): boolean {
  return !hasOtherNumber(mark, entry) && compareBorn(mark, entry) === "same";
}

/** Whether something shows that `entry` is another item than the marked one, certain or not. */
export function mayBeOtherItem(mark: ItemMark, entry: Entry): boolean {
  const born = compareBorn(mark, entry);
  return hasOtherNumber(mark, entry) || born === "other" || born === "unsure";
}

/** Whether `entry` is certainly another item that got the file number of the marked one. */
function hasReusedNumber(mark: ItemMark, entry: Entry): boolean {
  return (
    mark.identity !== undefined && mark.identity === entry.identity && compareBorn(mark, entry) === "other"
  );
}

/**
 * Whether `entry` is still what `mark` was taken of. The identity is left out: some network and
 * FUSE filesystems number an unchanged file anew.
 */
export function isUnchanged(mark: ItemMark, entry: Entry): boolean {
  return entry.kind === mark.kind && entry.size === mark.size && entry.mtimeMs === mark.mtimeMs;
}

/**
 * Whether two lookups of one path found the same item, unchanged. A new item can get the number, size
 * and time of the one it replaced, but not its creation time (where that is known).
 */
export function isSameItem(before: Entry, now: Entry): boolean {
  return isUnchanged(itemMark(before), now) && before.identity === now.identity && before.born === now.born;
}

/** Same kind, size and time; a link is made anew when it is copied, so its time says nothing. */
function looksLike(mark: ItemMark, entry: Entry): boolean {
  if (entry.kind !== mark.kind) return false;
  if (mark.kind === "symlink") return true;
  return entry.size === mark.size && Math.abs(entry.mtimeMs - mark.mtimeMs) <= TIME_TOLERANCE_MS;
}
