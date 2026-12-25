import type { JobDto } from "@fdash-app/contracts";
import { isPartlyDone, jobNote } from "@fdash-app/web-core";
import type { TFunction } from "i18next";
import { errorText } from "../features/errors/error-text.ts";
import { jobName } from "../features/jobs/job-label-text.ts";

/** Whether a job command applies to a job now (the command registry, with `targetJobId`). */
export type JobCommandEnabled = (commandId: string, jobId: string) => boolean;

/** What an ended job left undone, e.g. "3 skipped" (web-core `jobNote`); `undefined`: nothing. */
export function noteText(t: TFunction, job: JobDto): string | undefined {
  const note = jobNote(job);
  return note === undefined ? undefined : t(note.labelKey, { count: note.count });
}

/** A job's state in words, e.g. "Running", "Done, 3 skipped" or "Failed: disk full". */
export function statusText(t: TFunction, job: JobDto): string {
  if (job.status === "failed" && job.error !== undefined) {
    const message = errorText(t, { kind: "api", ...job.error });
    return t(job.retriedAs === undefined ? "jobs.failedWith" : "jobs.retriedWith", { message });
  }
  if (job.status === "failed" && job.retriedAs !== undefined) return t("jobs.retried");
  if (job.status === "interrupted" && job.notResumable !== undefined) return t("jobs.notResumable");
  if (job.status === "queued" && job.holdReason === "restart") return t("jobs.waitingForRestart");
  const status = t(`jobs.status.${job.status}`);
  const note = isPartlyDone(job) ? noteText(t, job) : undefined;
  return note === undefined ? status : t("jobs.statusNote", { status, note });
}

/** What the status line says when a job ended, e.g. `Done, 3 skipped: Copy "src" to /work/dst`. */
export function endedText(t: TFunction, job: JobDto): string {
  const label = jobName(t, job.label);
  if (isPartlyDone(job)) return t("jobs.ended.succeededPartly", { label, note: noteText(t, job) });
  if (job.status === "failed" && job.error === undefined) return t("jobs.ended.failedNoReason", { label });
  return t(`jobs.ended.${job.status}`, {
    label,
    message: job.error === undefined ? "" : errorText(t, { kind: "api", ...job.error }),
  });
}
