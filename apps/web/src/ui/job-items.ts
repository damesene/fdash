import { formatSegmentDisplay, type JobDto } from "@fdash-app/contracts";
import type { JobCardItem, JobRowItem, JobsSection, JobTileItem, TileAction } from "@fdash-app/ui-kit";
import {
  ENABLED_MODULES,
  isActiveJob,
  JOB_CARD_COMMAND_IDS,
  JOB_ROW_EXTRA_COMMAND_IDS,
  type JobsBarItem,
  jobsPanelList,
  progressFraction,
} from "@fdash-app/web-core";
import type { TFunction } from "i18next";
import { jobName } from "../features/jobs/job-label-text.ts";
import type { JobCorner } from "../features/jobs/use-job-corner.ts";
import { type JobCommandEnabled, statusText } from "./job-status.ts";
import { jobsBarModel, jobsButtonModel, jobTileItem, tileStatus } from "./jobs-bar-model.ts";
import type { JobsModel } from "./layouts/layout-props.ts";

/** Button text and accessible name of each core job command drawn as a text button. */
const ACTIONS: Readonly<Record<string, { readonly text: string; readonly label: string }>> = {
  "job.showReport": { text: "jobs.report", label: "jobs.reportJob" },
  "job.reviewPlan": { text: "jobs.reviewPlan", label: "jobs.reviewPlanJob" },
  "job.dismissCard": { text: "jobs.dismiss", label: "jobs.dismissJob" },
};

/** A text button's keys: the core's, or those of the module whose job action it is. */
function actionKeys(id: string): { readonly text: string; readonly label: string } {
  const module = ENABLED_MODULES.jobActions.find((action) => action.commandId === id);
  return ACTIONS[id] ?? { text: module?.textKey ?? id, label: module?.labelKey ?? id };
}

/** The job commands that apply as tile actions; each action's id is its command id. */
function actions(
  t: TFunction,
  jobId: string,
  label: string,
  ids: readonly string[],
  isEnabled: JobCommandEnabled,
): readonly TileAction[] {
  return ids
    .filter((id) => isEnabled(id, jobId))
    .map((id) => ({ id, text: t(actionKeys(id).text), label: t(actionKeys(id).label, { label }) }));
}

/** What the feature modules add to a job's row after its state (`Modules.jobDetails`). */
export type JobDetails = (job: JobDto) => readonly string[];

/**
 * A row's second line: the long label when it says more than the short one on the first line
 * (`Copy "a.txt" to /work/dst`), the state (with the error or the progress), what the modules add
 * (`details`), the item worked on, the counts.
 */
function rowDetail(
  t: TFunction,
  item: JobsBarItem,
  job: JobDto | undefined,
  tile: JobTileItem,
  details: JobDetails,
): string {
  const parts = [
    ...(tile.label === tile.text ? [] : [tile.label]),
    tileStatus(t, item, job),
    ...(job === undefined ? [] : details(job)),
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
  details: JobDetails,
): JobRowItem {
  const job = jobs.find((known) => known.id === item.jobId);
  const tile = jobTileItem(t, item, job, isEnabled, false);
  return {
    ...tile,
    detail: rowDetail(t, item, job, tile, details),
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
  details: JobDetails,
): readonly JobsSection[] {
  const list = jobsPanelList(jobs);
  const rows = (items: readonly JobsBarItem[]) =>
    items.map((item) => jobRow(t, item, jobs, isEnabled, details));
  return [
    { title: t("jobs.pendingGroup"), items: rows(list.pending) },
    { title: t("jobs.finishedGroup"), items: rows(list.finished) },
  ];
}

/**
 * The jobs as every layout gets them (`LayoutProps.jobs`): the jobs row, the jobs button, the list's state, the
 * list in two groups (pending, then finished; web-core `jobsPanelList`) and the outcome cards of
 * the desktop's corner. What feature modules put on the list's heading row is added by the shell
 * (`JobsModel.headingEnd`).
 */
export function jobsModel(
  t: TFunction,
  corner: JobCorner,
  jobs: readonly JobDto[],
  run: JobsModel["run"],
  isEnabled: JobCommandEnabled,
  details: JobDetails,
): JobsModel {
  return {
    open: corner.open,
    pinned: corner.pinned,
    panelId: corner.panelId,
    ...(corner.focusJobId === undefined ? {} : { focusJobId: corner.focusJobId }),
    bar: jobsBarModel(t, jobs, corner.lingering, isEnabled),
    all: jobsButtonModel(t, corner.summary, corner),
    sections: jobsSections(t, jobs, isEnabled, details),
    cards: corner.cards.cards.map((job) => jobCardItem(t, job, isEnabled)),
    more: corner.cards.more,
    run,
  };
}
