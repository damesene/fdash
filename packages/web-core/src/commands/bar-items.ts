/**
 * What the app header and the function-key bar offer (brief 11.4, 11.6, 11.7 item 1): command ids
 * with the label to show, decided here once. Every layout draws them in its own way (text buttons
 * or icon buttons in its header, its own bottom bar) and runs the chosen id through the command
 * registry, so a new header action or function key is one entry here.
 */

import type { JobsSummary } from "../jobs/job-cards.ts";

/** A count drawn on a bar item (the header's jobs button); `danger`: something failed. */
export interface BarBadge {
  readonly count: number;
  readonly tone: "default" | "danger";
}

/** A part of an item's accessible name after its label: the i18next key of a count ("2 running"). */
interface BarNamePart {
  readonly labelKey: string;
  readonly count: number;
}

/** A command a bar offers, the i18next key of its label, and whether it can run now. */
export interface BarItem {
  readonly commandId: string;
  readonly labelKey: string;
  readonly enabled: boolean;
  /** Counts drawn on the item, in order. */
  readonly badges?: readonly BarBadge[];
  /** What the counts mean, said after the label in the accessible name. */
  readonly nameParts?: readonly BarNamePart[];
}

interface BarEntry {
  readonly commandId: string;
  readonly labelKey: string;
}

/**
 * The header's commands, in order: upload and settings. Bookmarks open from the star of each path
 * row (the hotlist), so the header has none. Jobs open from the bottom-right corner or the phone's
 * progress strip (owner decisions 2026-12-20) and, while the jobs list holds something, from the
 * header's jobs button ({@link jobsHeaderItem}, owner decision 2026-12-21).
 */
export const HEADER_ENTRIES: readonly BarEntry[] = [
  { commandId: "file.upload", labelKey: "app.upload" },
  { commandId: "settings.open", labelKey: "app.settings" },
];

/** The function keys, in order; viewing arrives with plugins (M5). */
export const FUNCTION_KEY_ENTRIES: readonly BarEntry[] = [
  { commandId: "entry.rename", labelKey: "functionKeys.rename" },
  { commandId: "entry.view", labelKey: "functionKeys.view" },
  { commandId: "entry.copy", labelKey: "functionKeys.copy" },
  { commandId: "entry.move", labelKey: "functionKeys.move" },
  { commandId: "folder.create", labelKey: "functionKeys.newFolder" },
  { commandId: "entry.delete", labelKey: "functionKeys.delete" },
];

const withEnablement = (entries: readonly BarEntry[], isEnabled: (commandId: string) => boolean) =>
  entries.map((entry): BarItem => ({ ...entry, enabled: isEnabled(entry.commandId) }));

/**
 * The header's jobs button (owner decision 2026-12-21): shown while the jobs list holds anything
 * that runs, waits or failed, so the jobs open easily and it is clear that something is there.
 * One count of what runs, is queued or waits to be pasted; failed and interrupted jobs still
 * listed counted apart in the danger colour. Absent when nothing is there.
 */
export function jobsHeaderItem(summary: JobsSummary, enabled: boolean): BarItem | undefined {
  const nameParts = [
    { labelKey: "jobs.running", count: summary.active - summary.queued },
    { labelKey: "jobs.queued", count: summary.queued },
    { labelKey: "jobs.waiting", count: summary.waiting },
    { labelKey: "jobs.failed", count: summary.failed },
  ].filter((part) => part.count > 0);
  if (nameParts.length === 0) return undefined;
  const pending = summary.active + summary.waiting;
  const badges: BarBadge[] = [
    ...(pending > 0 ? [{ count: pending, tone: "default" as const }] : []),
    ...(summary.failed > 0 ? [{ count: summary.failed, tone: "danger" as const }] : []),
  ];
  return { commandId: "jobs.toggle", labelKey: "app.jobs", enabled, badges, nameParts };
}

/** The header's items now: the jobs button first while jobs are there ({@link jobsHeaderItem}). */
export function headerItems(
  isEnabled: (commandId: string) => boolean,
  jobs?: JobsSummary,
): readonly BarItem[] {
  const jobsItem = jobs === undefined ? undefined : jobsHeaderItem(jobs, isEnabled("jobs.toggle"));
  return [...(jobsItem === undefined ? [] : [jobsItem]), ...withEnablement(HEADER_ENTRIES, isEnabled)];
}

/** The function-key bar's items now. */
export function functionKeyItems(isEnabled: (commandId: string) => boolean): readonly BarItem[] {
  return withEnablement(FUNCTION_KEY_ENTRIES, isEnabled);
}
