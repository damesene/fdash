import { formatSegmentDisplay, type JobDto } from "@fdash/contracts";
import type { JobAction, JobCardItem, JobItem } from "@fdash/ui-kit";
import {
  isActiveJob,
  JOB_ACTION_COMMAND_IDS,
  JOB_CARD_COMMAND_IDS,
  jobsPanelList,
  progressFraction,
  type WaitingJob,
} from "@fdash/web-core";
import type { TFunction } from "i18next";
import type { JobCorner } from "../features/jobs/use-job-corner.ts";
import { draftTitle } from "./app-shell-parts.ts";
import { type JobCommandEnabled, statusText } from "./job-status.ts";
import { jobsBarModel } from "./jobs-bar-model.ts";
import type { JobsModel } from "./layouts/layout-props.ts";

/** Button text and accessible name of each job command. */
const ACTIONS: Readonly<
  Record<
    (typeof JOB_ACTION_COMMAND_IDS)[number] | (typeof JOB_CARD_COMMAND_IDS)[number],
    { label: string; name: string }
  >
> = {
  "job.answer": { label: "jobs.answer", name: "jobs.answerJob" },
  "job.showReport": { label: "jobs.report", name: "jobs.reportJob" },
  "job.reviewPlan": { label: "jobs.reviewPlan", name: "jobs.reviewPlanJob" },
  "job.cancel": { label: "jobs.cancel", name: "jobs.cancelJob" },
  "job.retry": { label: "jobs.retry", name: "jobs.retryJob" },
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

/** A job's outcome as its card in the corner shows it (done, failed, a plugin task's report). */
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

/** A waiting job's label: a clipboard draft's made from what it holds (translated), else the core's. */
function waitingLabel(t: TFunction, waiting: WaitingJob): string {
  return waiting.clipboard === undefined ? waiting.label : draftTitle(t, waiting.clipboard);
}

/**
 * A job waiting for Start in the jobs list (owner decisions 2026-12-20, MiXplorer, and 2026-12-21;
 * ADR-0027): "Copy · a.txt" or a plugin's "Unpack backup.zip", "Not started", the primary "Start"
 * as an icon button named "Start Copy · a.txt here" (`job.start`, which runs it into the active
 * tab's folder; disabled where it cannot go) and an X that discards it (`job.discard`). Both run
 * on this job (`targetJobId`).
 */
function draftActions(t: TFunction, draft: WaitingJob, isEnabled: JobCommandEnabled): JobAction[] {
  const label = waitingLabel(t, draft);
  return [
    {
      id: "job.start",
      label: t("jobs.start"),
      name: t("jobs.startHereJob", { label }),
      primary: true,
      icon: "start",
      disabled: !isEnabled("job.start", draft.jobId),
    },
    {
      id: "job.discard",
      label: t("jobs.discard"),
      name: t("jobs.discardJob", { label }),
      icon: "discard",
    },
  ];
}

function draftListItem(t: TFunction, draft: WaitingJob, isEnabled: JobCommandEnabled): JobItem {
  return {
    id: draft.jobId,
    label: waitingLabel(t, draft),
    status: t("jobs.notStarted"),
    showProgress: false,
    actions: draftActions(t, draft, isEnabled),
  };
}

/**
 * The jobs as every layout gets them (`LayoutProps.jobs`): the jobs bar, the list's state, the list
 * (the clipboard drafts waiting to be pasted first) and the outcome cards of the desktop's corner.
 */
export function jobsModel(
  t: TFunction,
  corner: JobCorner,
  jobs: readonly JobDto[],
  run: JobsModel["run"],
  isEnabled: JobCommandEnabled,
): JobsModel {
  const list = jobsPanelList(jobs);
  return {
    open: corner.open,
    pinned: corner.pinned,
    panelId: corner.panelId,
    ...(corner.focusJobId === undefined ? {} : { focusJobId: corner.focusJobId }),
    bar: jobsBarModel(t, jobs, corner.summary, corner, isEnabled),
    items: [
      ...list.drafts.map((draft) => draftListItem(t, draft, isEnabled)),
      ...list.jobs.map((job) => jobListItem(t, job, isEnabled)),
    ],
    cards: corner.cards.cards.map((job) => jobCardItem(t, job, isEnabled)),
    more: corner.cards.more,
    run,
  };
}
