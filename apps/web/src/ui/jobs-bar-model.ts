import type { JobDto } from "@fdash/contracts";
import type { JobChipItem, JobsBarProps } from "@fdash/ui-kit";
import { type JobsBarItem, type JobsSummary, jobsBarAllItem, jobsBarItems } from "@fdash/web-core";
import type { TFunction } from "i18next";
import { draftTitle } from "./app-shell-parts.ts";
import { type JobCommandEnabled, statusText } from "./job-status.ts";
import { itemName } from "./layouts/header-actions.ts";

/** The accessible name of each glyph command of a chip; `{{label}}` is the job's label. */
const NAMES: Readonly<Record<NonNullable<JobsBarItem["leadCommandId" | "endCommandId"]>, string>> = {
  "job.start": "jobs.startHereJob",
  "job.retry": "jobs.retryJob",
  "job.answer": "jobs.answerJob",
  "clipboard.clear": "jobs.discardJob",
  "job.cancel": "jobs.cancelJob",
  "job.remove": "jobs.removeJob",
};

const LEAD_ICONS = { "job.start": "start", "job.retry": "retry", "job.answer": "answer" } as const;

/** What a chip's details say after its label: the state, and how far a running job got. */
function chipStatus(t: TFunction, item: JobsBarItem, job: JobDto | undefined): string {
  const status = job === undefined || job.status === "draft" ? t("jobs.notStarted") : statusText(t, job);
  if (item.fraction === undefined) return status;
  return t("jobs.statusProgress", { status, percent: Math.round(item.fraction * 100) });
}

function chip(t: TFunction, item: JobsBarItem, job: JobDto | undefined, isEnabled: JobCommandEnabled) {
  const label = item.draft === undefined ? item.label : draftTitle(t, item.draft);
  const button = (commandId: keyof typeof NAMES) => ({
    commandId,
    name: t(NAMES[commandId], { label }),
    ...(isEnabled(commandId, item.jobId) ? {} : { disabled: true }),
  });
  const { leadCommandId, endCommandId } = item;
  return {
    id: item.jobId,
    label,
    tone: item.kind === "notStarted" ? "waiting" : item.kind === "failed" ? "failed" : "plain",
    ...(leadCommandId === undefined
      ? {}
      : { lead: { ...button(leadCommandId), icon: LEAD_ICONS[leadCommandId] } }),
    ...(item.kind === "queued" ? { marker: "queued" as const } : {}),
    ...(endCommandId === undefined ? {} : { end: button(endCommandId) }),
    details: {
      commandId: item.detailsCommandId,
      name: t("jobs.chipDetails", { label, status: chipStatus(t, item, job) }),
    },
    ...(item.kind === "running"
      ? {
          progress: {
            label: t("jobs.progress", { label }),
            ...(item.fraction === undefined ? {} : { fraction: item.fraction }),
          },
        }
      : {}),
  } satisfies JobChipItem;
}

/** The jobs bar's content, or `null` while nothing is pending (the bar hides; owner 2026-12-21). */
export interface JobsBarModel {
  readonly label: string;
  readonly items: readonly JobChipItem[];
  readonly all: JobsBarProps["all"];
}

/**
 * The jobs bar as every layout draws it: the pending jobs as chips, newest first (`jobsBarItems`,
 * web-core), with their labels and button names translated, and the All jobs button with its
 * counts. `expanded` and `controls` say whether the jobs list it opens is shown.
 */
export function jobsBarModel(
  t: TFunction,
  jobs: readonly JobDto[],
  summary: JobsSummary,
  list: { readonly open: boolean; readonly panelId: string },
  isEnabled: JobCommandEnabled,
): JobsBarModel | null {
  const items = jobsBarItems(jobs);
  if (items.length === 0) return null;
  const all = jobsBarAllItem(summary, true);
  return {
    label: t("jobs.bar"),
    items: items.map((item) =>
      chip(
        t,
        item,
        jobs.find((job) => job.id === item.jobId),
        isEnabled,
      ),
    ),
    all: { name: itemName(t, all), badges: all.badges ?? [], expanded: list.open, controls: list.panelId },
  };
}
