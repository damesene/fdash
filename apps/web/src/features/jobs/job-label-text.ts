import type { JobLabelDto } from "@fdash-app/contracts";
import { jobLabelLong, jobLabelShort } from "@fdash-app/web-core";
import type { TFunction } from "i18next";

/**
 * A job's label in the user's words (web-core `job-label.ts` with the app's translations): the
 * short form a chip shows ("Copy · a.txt") and the long form that names the job to assistive
 * technology and in messages (`Copy "a.txt" to /work/dst`).
 */
export function jobLabelTexts(
  t: TFunction,
  label: JobLabelDto,
): { readonly short: string; readonly long: string } {
  const translate = (key: string, values?: Readonly<Record<string, string | number>>) =>
    t(key, { ...values });
  return { short: jobLabelShort(label, translate), long: jobLabelLong(label, translate) };
}

/** The long form alone: how messages and accessible names name a job. */
export function jobName(t: TFunction, label: JobLabelDto): string {
  return jobLabelTexts(t, label).long;
}
