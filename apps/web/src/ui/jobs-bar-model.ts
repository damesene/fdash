import type { JobDto } from "@fdash/contracts";
import type { CountBadge, JobTileItem, TileAction } from "@fdash/ui-kit";
import {
  type BarItem,
  type JobsBarItem,
  type JobsSummary,
  jobsBarAllItem,
  jobsBarItems,
} from "@fdash/web-core";
import type { TFunction } from "i18next";
import { jobLabelTexts } from "../features/jobs/job-label-text.ts";
import { type JobCommandEnabled, statusText } from "./job-status.ts";

/** The accessible name of each glyph command of a chip; `{{label}}` is the job's label. */
const NAMES: Readonly<Record<NonNullable<JobsBarItem["leadCommandId" | "endCommandId"]>, string>> = {
  "job.start": "jobs.startHereJob",
  "job.retry": "jobs.retryJob",
  "job.answer": "jobs.answerJob",
  "job.discard": "jobs.discardJob",
  "job.cancel": "jobs.cancelJob",
  "job.remove": "jobs.removeJob",
};

/** The glyph and colour of each lead command: Start filled, Retry in the danger colour, Answer in the accent. */
const LEADS = {
  "job.start": { icon: "start", tone: "primary" },
  "job.retry": { icon: "retry", tone: "danger" },
  "job.answer": { icon: "answer", tone: "accent" },
} as const;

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
 * jobs list (owner decision 2026-12-21): the short label it shows ("Copy · a.txt") and the long
 * one it is named by (`Copy "a.txt" to /work/dst`), its tone and marker, the progress fill of a
 * running or done job and the glyph buttons named after the job. A chip's label opens the job's
 * details (`withDetails`); a row's is text.
 */
export function jobTileItem(
  t: TFunction,
  item: JobsBarItem,
  job: JobDto | undefined,
  isEnabled: JobCommandEnabled,
  withDetails: boolean,
): JobTileItem {
  const { short, long: label } = jobLabelTexts(t, item.label);
  // A tile action's id is the command it runs (`jobs.run` in the layouts maps it back).
  const button = (commandId: keyof typeof NAMES): TileAction => ({
    id: commandId,
    label: t(NAMES[commandId], { label }),
    ...(isEnabled(commandId, item.jobId) ? {} : { disabled: true }),
  });
  const { leadCommandId, endCommandId, kind } = item;
  const marker = kind === "queued" || kind === "done" || kind === "cancelled" ? MARKERS[kind] : undefined;
  return {
    id: item.jobId,
    label: short,
    name: label,
    tone: TONES[kind],
    ...(leadCommandId === undefined ? {} : { lead: { ...button(leadCommandId), ...LEADS[leadCommandId] } }),
    ...(marker === undefined ? {} : { marker }),
    ...(endCommandId === undefined ? {} : { end: button(endCommandId) }),
    ...(withDetails
      ? {
          details: {
            id: item.detailsCommandId,
            label: t("jobs.chipDetails", { label, status: tileStatus(t, item, job) }),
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

/** The jobs row's content, or `null` while it has no chips (the row hides; owner 2026-12-21). */
export interface JobsBarModel {
  readonly label: string;
  readonly items: readonly JobTileItem[];
}

/** The jobs button's word and its accessible name with the counts. */
export interface JobsButtonLabel {
  readonly text: string;
  readonly name: string;
}

/**
 * The jobs button at the end of the status line, always there (owner decision 2026-12-21): "All
 * jobs" on a desktop, "Jobs" on a phone (each layout picks one), the pending and failed counts,
 * and whether the jobs list it opens is shown.
 */
export interface JobsButtonModel {
  readonly long: JobsButtonLabel;
  readonly short: JobsButtonLabel;
  readonly badges: readonly CountBadge[];
  readonly expanded: boolean;
  readonly controls: string;
}

/**
 * The jobs row as every layout draws it: the pending jobs and those that just finished
 * (`lingering`) as chips, newest first (`jobsBarItems`, web-core), with their labels and button
 * names translated.
 */
export function jobsBarModel(
  t: TFunction,
  jobs: readonly JobDto[],
  lingering: ReadonlySet<string>,
  isEnabled: JobCommandEnabled,
): JobsBarModel | null {
  const items = jobsBarItems(jobs, lingering);
  if (items.length === 0) return null;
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
  };
}

/** The jobs button with its counts (`jobsBarAllItem`, web-core). */
export function jobsButtonModel(
  t: TFunction,
  summary: JobsSummary,
  list: { readonly open: boolean; readonly panelId: string },
): JobsButtonModel {
  const all = jobsBarAllItem(summary, true);
  const label = (labelKey: string) => ({ text: t(labelKey), name: itemName(t, { ...all, labelKey }) });
  return {
    long: label("jobs.all"),
    short: label("jobs.short"),
    badges: all.badges ?? [],
    expanded: list.open,
    controls: list.panelId,
  };
}

/** A bar item's accessible name: its label and what its counts mean ("All jobs (2 running)"). */
function itemName(t: TFunction, item: BarItem): string {
  const label = t(item.labelKey);
  const counts = (item.nameParts ?? []).map((part) => t(part.labelKey, { count: part.count }));
  return counts.length === 0 ? label : t("app.namedCounts", { label, counts: counts.join(", ") });
}
