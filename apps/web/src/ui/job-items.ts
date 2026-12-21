import { formatSegmentDisplay, type JobDto } from "@fdash/contracts";
import type { JobCardItem, JobRowItem, JobsSection, JobTileItem, TileAction } from "@fdash/ui-kit";
import {
  isActiveJob,
  JOB_CARD_COMMAND_IDS,
  JOB_ROW_EXTRA_COMMAND_IDS,
  type JobsBarItem,
  jobsPanelList,
  progressFraction,
} from "@fdash/web-core";
import type { TFunction } from "i18next";
import { jobName } from "../features/jobs/job-label-text.ts";
import type { JobCorner } from "../features/jobs/use-job-corner.ts";
import { type JobCommandEnabled, statusText } from "./job-status.ts";
import { jobsBarModel, jobsButtonModel, jobTileItem, tileStatus } from "./jobs-bar-model.ts";
import type { JobsModel } from "./layouts/layout-props.ts";

/** Button text and accessible name of each job command drawn as a text button. */
const ACTIONS: Readonly<
  Record<
    (typeof JOB_ROW_EXTRA_COMMAND_IDS)[number] | (typeof JOB_CARD_COMMAND_IDS)[number],
    { text: string; label: string }
  >
> = {
  "job.showReport": { text: "jobs.report", label: "jobs.reportJob" },
  "job.reviewPlan": { text: "jobs.reviewPlan", label: "jobs.reviewPlanJob" },
  "job.retry": { text: "jobs.retry", label: "jobs.retryJob" },
  "job.dismissCard": { text: "jobs.dismiss", label: "jobs.dismissJob" },
};

/** The job commands that apply as tile actions; each action's id is its command id. */
function actions(
  t: TFunction,
  jobId: string,
  label: string,
  ids: readonly (keyof typeof ACTIONS)[],
  isEnabled: JobCommandEnabled,
): readonly TileAction[] {
  return ids
    .filter((id) => isEnabled(id, jobId))
    .map((id) => ({ id, text: t(ACTIONS[id].text), label: t(ACTIONS[id].label, { label }) }));
}

/** A row's time as the jobs list shows it: short, relative to now (`Formatters.shortDate`). */
export type JobTimeText = (ms: number) => string;

/**
 * A row's second line: the long label when it says more than the short one on the first line
 * (`Copy "a.txt" to /work/dst`), the state (with the error or the progress), when the job ran
 * (owner decision 2026-12-21: ended, started or created, web-core `jobTime`), the item worked on,
 * the counts.
 */
function rowDetail(
  t: TFunction,
  item: JobsBarItem,
  job: JobDto | undefined,
  tile: JobTileItem,
  time: JobTimeText,
): string {
  const parts = [
    ...(tile.label === tile.text ? [] : [tile.label]),
    tileStatus(t, item, job),
    time(item.time),
  ];
  if (job !== undefined && isActiveJob(job)) {
    const current = job.progress.currentItem;
    if (current !== undefined) parts.push(formatSegmentDisplay(current.segments.at(-1) ?? current.rootId));
    const { itemsDone, itemsTotal } = job.progress;
    if (itemsTotal !== undefined && itemsTotal > 0) {
      parts.push(t("jobs.itemsCount", { done: itemsDone, total: itemsTotal }));
    }
  }
  return parts.join(" · ");
}

/**
 * A job as a row of the jobs list (owner decision 2026-12-21): its tile as its chip on the jobs
 * bar draws it (label, colours, fill, Start, Retry or Answer and the X), its details on a second
 * line, and a plugin task's Report or Review as text buttons there.
 */
function jobRow(
  t: TFunction,
  item: JobsBarItem,
  jobs: readonly JobDto[],
  isEnabled: JobCommandEnabled,
  time: JobTimeText,
): JobRowItem {
  const job = jobs.find((known) => known.id === item.jobId);
  const tile = jobTileItem(t, item, job, isEnabled, false);
  return {
    ...tile,
    detail: rowDetail(t, item, job, tile, time),
    actions: actions(t, item.jobId, tile.label, JOB_ROW_EXTRA_COMMAND_IDS, isEnabled),
  };
}

/** A job's outcome as its card in the corner shows it (failed, a plugin task's report or plan). */
export function jobCardItem(t: TFunction, job: JobDto, isEnabled: JobCommandEnabled): JobCardItem {
  const fraction = progressFraction(job);
  const label = jobName(t, job.label);
  return {
    id: job.id,
    label,
    status: statusText(t, job),
    failed: job.status === "failed" || job.status === "interrupted",
    showProgress: isActiveJob(job),
    ...(fraction === undefined ? {} : { fraction }),
    actions: actions(t, job.id, label, JOB_CARD_COMMAND_IDS, isEnabled),
  };
}

/** The jobs list in two groups: pending, then finished (web-core `jobsPanelList`). */
export function jobsSections(
  t: TFunction,
  jobs: readonly JobDto[],
  isEnabled: JobCommandEnabled,
  time: JobTimeText,
): readonly JobsSection[] {
  const list = jobsPanelList(jobs);
  const rows = (items: readonly JobsBarItem[]) => items.map((item) => jobRow(t, item, jobs, isEnabled, time));
  return [
    { title: t("jobs.pendingGroup"), items: rows(list.pending) },
    { title: t("jobs.finishedGroup"), items: rows(list.finished) },
  ];
}

/**
 * The jobs as every layout gets them (`LayoutProps.jobs`): the jobs row, the jobs button, the list's state, the
 * list in two groups (pending, then finished; web-core `jobsPanelList`) with whether "Clear
 * finished" has anything to remove, and the outcome cards of the desktop's corner.
 */
export function jobsModel(
  t: TFunction,
  corner: JobCorner,
  jobs: readonly JobDto[],
  run: JobsModel["run"],
  isEnabled: JobCommandEnabled,
  time: JobTimeText,
): JobsModel {
  return {
    open: corner.open,
    pinned: corner.pinned,
    panelId: corner.panelId,
    ...(corner.focusJobId === undefined ? {} : { focusJobId: corner.focusJobId }),
    bar: jobsBarModel(t, jobs, corner.lingering, isEnabled),
    all: jobsButtonModel(t, corner.summary, corner),
    sections: jobsSections(t, jobs, isEnabled, time),
    canClearFinished: jobsPanelList(jobs).clearable,
    cards: corner.cards.cards.map((job) => jobCardItem(t, job, isEnabled)),
    more: corner.cards.more,
    run,
  };
}
