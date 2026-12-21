import type { JobDto } from "@fdash/contracts";
import type { JobsBarProps, JobTileItem } from "@fdash/ui-kit";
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
  "job.discard": "jobs.discardJob",
  "job.cancel": "jobs.cancelJob",
  "job.remove": "jobs.removeJob",
};

const LEAD_ICONS = { "job.start": "start", "job.retry": "retry", "job.answer": "answer" } as const;

/** What a tile says after its label: the state, and how far a running job got. */
export function tileStatus(t: TFunction, item: JobsBarItem, job: JobDto | undefined): string {
  const status = job === undefined || job.status === "draft" ? t("jobs.notStarted") : statusText(t, job);
  if (item.kind !== "running" || item.fraction === undefined) return status;
  return t("jobs.statusProgress", { status, percent: Math.round(item.fraction * 100) });
}

const TONES = {
  notStarted: "waiting",
  queued: "plain",
  running: "plain",
  asking: "plain",
  failed: "failed",
  done: "plain",
  cancelled: "muted",
} as const satisfies Record<JobsBarItem["kind"], JobTileItem["tone"]>;

const MARKERS = { queued: "queued", done: "done", cancelled: "cancelled" } as const;

/**
 * A job's tile (web-core `JobsBarItem`) as ui-kit draws it, a chip of the jobs bar or a row of the
 * jobs list (owner decision 2026-12-21): the label (a draft's made from what it holds), its tone
 * and marker, the progress fill of a running or done job and the glyph buttons named after the
 * job. A chip's label opens the job's details (`withDetails`); a row's is text.
 */
export function jobTileItem(
  t: TFunction,
  item: JobsBarItem,
  job: JobDto | undefined,
  isEnabled: JobCommandEnabled,
  withDetails: boolean,
): JobTileItem {
  const label = item.draft === undefined ? item.label : draftTitle(t, item.draft);
  const button = (commandId: keyof typeof NAMES) => ({
    commandId,
    name: t(NAMES[commandId], { label }),
    ...(isEnabled(commandId, item.jobId) ? {} : { disabled: true }),
  });
  const { leadCommandId, endCommandId, kind } = item;
  const marker = kind === "queued" || kind === "done" || kind === "cancelled" ? MARKERS[kind] : undefined;
  return {
    id: item.jobId,
    label,
    tone: TONES[kind],
    ...(leadCommandId === undefined
      ? {}
      : { lead: { ...button(leadCommandId), icon: LEAD_ICONS[leadCommandId] } }),
    ...(marker === undefined ? {} : { marker }),
    ...(endCommandId === undefined ? {} : { end: button(endCommandId) }),
    ...(withDetails
      ? {
          details: {
            commandId: item.detailsCommandId,
            name: t("jobs.chipDetails", { label, status: tileStatus(t, item, job) }),
          },
        }
      : {}),
    ...(kind === "running" || kind === "done"
      ? {
          progress: {
            label: t("jobs.progress", { label }),
            ...(item.fraction === undefined ? {} : { fraction: item.fraction }),
          },
        }
      : {}),
  };
}

/** The jobs bar's content, or `null` while it has no chips (the bar hides; owner 2026-12-21). */
export interface JobsBarModel {
  readonly label: string;
  readonly items: readonly JobTileItem[];
  readonly all: JobsBarProps["all"];
}

/**
 * The jobs bar as every layout draws it: the pending jobs and those that just finished
 * (`lingering`) as chips, newest first (`jobsBarItems`, web-core), with their labels and button
 * names translated, and the All jobs button with its counts. `expanded` and `controls` say whether
 * the jobs list it opens is shown.
 */
export function jobsBarModel(
  t: TFunction,
  jobs: readonly JobDto[],
  summary: JobsSummary,
  list: { readonly open: boolean; readonly panelId: string; readonly lingering: ReadonlySet<string> },
  isEnabled: JobCommandEnabled,
): JobsBarModel | null {
  const items = jobsBarItems(jobs, list.lingering);
  if (items.length === 0) return null;
  const all = jobsBarAllItem(summary, true);
  return {
    label: t("jobs.bar"),
    items: items.map((item) =>
      jobTileItem(
        t,
        item,
        jobs.find((job) => job.id === item.jobId),
        isEnabled,
        true,
      ),
    ),
    all: { name: itemName(t, all), badges: all.badges ?? [], expanded: list.open, controls: list.panelId },
  };
}
