import { formatSegmentDisplay, type JobDto } from "@fdash/contracts";
import type { JobAction, JobCardItem, JobItem } from "@fdash/ui-kit";
import {
  type ClipboardDraft,
  isActiveJob,
  JOB_ACTION_COMMAND_IDS,
  JOB_CARD_COMMAND_IDS,
  type JobsSummary,
  jobsPanelList,
  progressFraction,
} from "@fdash/web-core";
import type { TFunction } from "i18next";
import { reasonText } from "../features/errors/error-text.ts";
import type { JobCorner } from "../features/jobs/use-job-corner.ts";
import { draftTitle } from "./app-shell-parts.ts";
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
  "job.showReport": { label: "jobs.report", name: "jobs.reportJob" },
  "job.reviewPlan": { label: "jobs.reviewPlan", name: "jobs.reviewPlanJob" },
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

/**
 * A clipboard draft as a job that has not started (owner decisions 2026-12-20, MiXplorer, and
 * 2026-12-21): "Copy · a.txt", "Not started", the primary "Start" as an icon button named "Start
 * Copy · a.txt here" (`job.start`, which pastes it into the active tab's folder; disabled where it
 * cannot go) and an X that discards it. Both run on this draft (`targetJobId`).
 */
function draftActions(t: TFunction, draft: ClipboardDraft, isEnabled: JobCommandEnabled): JobAction[] {
  const label = draftTitle(t, draft);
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
      id: "clipboard.clear",
      label: t("jobs.discard"),
      name: t("jobs.discardJob", { label }),
      icon: "discard",
    },
  ];
}

function draftListItem(t: TFunction, draft: ClipboardDraft, isEnabled: JobCommandEnabled): JobItem {
  return {
    id: draft.jobId,
    label: draftTitle(t, draft),
    status: t("jobs.notStarted"),
    showProgress: false,
    actions: draftActions(t, draft, isEnabled),
  };
}

function draftCardItem(t: TFunction, draft: ClipboardDraft, isEnabled: JobCommandEnabled): JobCardItem {
  return { ...draftListItem(t, draft, isEnabled), failed: false };
}

/** The parts of the indicator's and the strip's words: jobs running (and how far), drafts waiting. */
function summaryParts(t: TFunction, summary: JobsSummary) {
  const { active: count, waiting, percent } = summary;
  const waitingText = waiting === 0 ? [] : [t("jobs.waiting", { count: waiting })];
  if (count === 0) return { running: [], runningText: [], strip: [], waitingText };
  if (percent === undefined) {
    return {
      running: [t("jobs.running", { count })],
      runningText: [t("jobs.indicatorText", { count })],
      strip: [t("jobs.stripText", { count })],
      waitingText,
    };
  }
  return {
    running: [t("jobs.runningProgress", { count, percent })],
    runningText: [t("jobs.indicatorTextProgress", { count, percent })],
    strip: [t("jobs.stripTextProgress", { count, percent })],
    waitingText,
  };
}

/**
 * What the jobs indicator and the phone's strip say: their accessible name ("Jobs, 2 running, 40
 * %, 1 waiting to paste") and their text. Drafts are counted apart from running jobs.
 */
export function jobsLabels(
  t: TFunction,
  summary: JobsSummary,
): { readonly label: string; readonly text: string; readonly stripText: string } {
  const parts = summaryParts(t, summary);
  const said = [...parts.running, ...parts.waitingText];
  if (said.length === 0) return { label: t("jobs.indicator"), text: t("jobs.indicator"), stripText: "" };
  const separator = t("jobs.separator");
  return {
    label: [t("jobs.indicator"), ...said].join(", "),
    text: [...parts.runningText, ...parts.waitingText].join(separator),
    stripText: [...parts.strip, ...parts.waitingText].join(separator),
  };
}

/**
 * The jobs as every layout gets them (`LayoutProps.jobs`): the corner's state, the list and the
 * cards, the clipboard drafts waiting to be pasted first in both.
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
    summary: corner.summary,
    items: [
      ...list.drafts.map((draft) => draftListItem(t, draft, isEnabled)),
      ...list.jobs.map((job) => jobListItem(t, job, isEnabled)),
    ],
    cards: [
      ...corner.cards.drafts.map((draft) => draftCardItem(t, draft, isEnabled)),
      ...corner.cards.cards.map((job) => jobCardItem(t, job, isEnabled)),
    ],
    more: corner.cards.more,
    run,
  };
}
