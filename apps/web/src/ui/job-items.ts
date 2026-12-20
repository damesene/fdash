import { formatSegmentDisplay, type JobDto } from "@fdash/contracts";
import type { JobCardItem, JobItem } from "@fdash/ui-kit";
import {
  isActiveJob,
  JOB_ACTION_COMMAND_IDS,
  JOB_CARD_COMMAND_IDS,
  type JobsSummary,
  progressFraction,
} from "@fdash/web-core";
import type { TFunction } from "i18next";
import { reasonText } from "../features/errors/error-text.ts";
import type { JobCorner } from "../features/jobs/use-job-corner.ts";
import type { JobsModel } from "./layouts/layout-props.ts";

/** Whether a job command applies to a job now (the command registry, with `targetJobId`). */
export type JobCommandEnabled = (commandId: string, jobId: string) => boolean;

/** Button text and accessible name of each job command. */
const ACTIONS: Readonly<
  Record<
    (typeof JOB_ACTION_COMMAND_IDS)[number] | (typeof JOB_CARD_COMMAND_IDS)[number],
    { label: string; name: string }
  >
> = {
  "job.answer": { label: "jobs.answer", name: "jobs.answerJob" },
  "job.cancel": { label: "jobs.cancel", name: "jobs.cancelJob" },
  "job.resume": { label: "jobs.resume", name: "jobs.resumeJob" },
  "job.remove": { label: "jobs.remove", name: "jobs.removeJob" },
  "job.dismissCard": { label: "jobs.dismiss", name: "jobs.dismissJob" },
};

function actions(
  t: TFunction,
  job: JobDto,
  ids: readonly (keyof typeof ACTIONS)[],
  isEnabled: JobCommandEnabled,
) {
  return ids
    .filter((id) => isEnabled(id, job.id))
    .map((id) => ({ id, label: t(ACTIONS[id].label), name: t(ACTIONS[id].name, { label: job.label }) }));
}

/** A job's state in words, e.g. "Running" or "Failed: disk full". */
function statusText(t: TFunction, job: JobDto): string {
  if (job.status === "failed" && job.error !== undefined) {
    return t("jobs.failedWith", { message: reasonText(t, job.error.code) });
  }
  if (job.status === "interrupted" && job.notResumable !== undefined) return t("jobs.notResumable");
  return t(`jobs.status.${job.status}`);
}

/** A job as the jobs panel and sheet list it: state, progress, the item being worked on, actions. */
export function jobListItem(t: TFunction, job: JobDto, isEnabled: JobCommandEnabled): JobItem {
  const fraction = progressFraction(job);
  const current = job.progress.currentItem;
  return {
    id: job.id,
    label: job.label,
    status: statusText(t, job),
    showProgress: isActiveJob(job),
    ...(fraction === undefined ? {} : { fraction }),
    ...(current === undefined || !isActiveJob(job)
      ? {}
      : { detail: formatSegmentDisplay(current.segments.at(-1) ?? current.rootId) }),
    actions: actions(t, job, JOB_ACTION_COMMAND_IDS, isEnabled),
  };
}

/** A job as its card in the corner shows it. */
export function jobCardItem(t: TFunction, job: JobDto, isEnabled: JobCommandEnabled): JobCardItem {
  const fraction = progressFraction(job);
  return {
    id: job.id,
    label: job.label,
    status: statusText(t, job),
    failed: job.status === "failed" || job.status === "interrupted",
    showProgress: isActiveJob(job),
    ...(fraction === undefined ? {} : { fraction }),
    actions: actions(t, job, JOB_CARD_COMMAND_IDS, isEnabled),
  };
}

/** What the jobs indicator and the phone's strip say: their accessible name and their text. */
export function jobsLabels(
  t: TFunction,
  summary: JobsSummary,
): { readonly label: string; readonly text: string; readonly stripText: string } {
  const { active: count, percent } = summary;
  if (count === 0) return { label: t("jobs.indicator"), text: t("jobs.indicator"), stripText: "" };
  if (percent === undefined) {
    return {
      label: t("jobs.indicatorRunning", { count }),
      text: t("jobs.indicatorText", { count }),
      stripText: t("jobs.stripText", { count }),
    };
  }
  return {
    label: t("jobs.indicatorProgress", { count, percent }),
    text: t("jobs.indicatorTextProgress", { count, percent }),
    stripText: t("jobs.stripTextProgress", { count, percent }),
  };
}

/** The jobs as every layout gets them (`LayoutProps.jobs`): the corner's state, the list and the cards. */
export function jobsModel(
  t: TFunction,
  corner: JobCorner,
  jobs: readonly JobDto[],
  run: JobsModel["run"],
  isEnabled: JobCommandEnabled,
): JobsModel {
  return {
    open: corner.open,
    pinned: corner.pinned,
    panelId: corner.panelId,
    summary: corner.summary,
    items: jobs.map((job) => jobListItem(t, job, isEnabled)),
    cards: corner.cards.cards.map((job) => jobCardItem(t, job, isEnabled)),
    more: corner.cards.more,
    run,
  };
}
