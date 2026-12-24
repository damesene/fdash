/**
 * What a job that ended left undone, from its `result`: how many items it skipped (an existing name
 * with the policy "skip", a name the target cannot store, a link it cannot recreate) and what it
 * warned about. Only the jobs that run a plan report them (copy, move, delete, rename, plugin
 * operations); an upload, a download or a plugin task never does, so nothing is said about those.
 */
import type { JobDto } from "@fdash-app/contracts";

/** Warnings a job's row shows; the rest is a count (a job may warn once per file). */
const MAX_SHOWN_WARNINGS = 3;

/** A counted text: `count` chooses the plural of `labelKey`. */
export interface JobNote {
  readonly labelKey: "jobs.skipped" | "jobs.warnings";
  readonly count: number;
}

/** What to add to an ended job's state ("3 skipped"); the warnings count only without a skipped item. */
export function jobNote(job: JobDto): JobNote | undefined {
  if (job.status !== "succeeded" && job.status !== "failed" && job.status !== "cancelled") return undefined;
  const skipped = job.result?.itemsSkipped ?? 0;
  if (skipped > 0) return { labelKey: "jobs.skipped", count: skipped };
  const warnings = job.result?.warnings?.length ?? 0;
  return warnings > 0 ? { labelKey: "jobs.warnings", count: warnings } : undefined;
}

/** A job that ended well but not with everything done: not a full success, and no error. */
export function isPartlyDone(job: JobDto): boolean {
  return job.status === "succeeded" && jobNote(job) !== undefined;
}

/** The warnings of an ended job for its details: the first ones, and how many more there are. */
export function jobWarnings(job: JobDto): { readonly shown: readonly string[]; readonly more: number } {
  const all = job.result?.warnings ?? [];
  return { shown: all.slice(0, MAX_SHOWN_WARNINGS), more: Math.max(0, all.length - MAX_SHOWN_WARNINGS) };
}
