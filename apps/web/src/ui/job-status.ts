import type { JobDto } from "@fdash-app/contracts";
import type { TFunction } from "i18next";
import { reasonText } from "../features/errors/error-text.ts";

/** Whether a job command applies to a job now (the command registry, with `targetJobId`). */
export type JobCommandEnabled = (commandId: string, jobId: string) => boolean;

/** A job's state in words, e.g. "Running" or "Failed: disk full". */
export function statusText(t: TFunction, job: JobDto): string {
  if (job.status === "failed" && job.error !== undefined) {
    const message = reasonText(t, job.error.code);
    return t(job.retriedAs === undefined ? "jobs.failedWith" : "jobs.retriedWith", { message });
  }
  if (job.status === "failed" && job.retriedAs !== undefined) return t("jobs.retried");
  if (job.status === "interrupted" && job.notResumable !== undefined) return t("jobs.notResumable");
  if (job.status === "queued" && job.holdReason === "restart") return t("jobs.waitingForRestart");
  return t(`jobs.status.${job.status}`);
}
