import type { Locator } from "@playwright/test";
import type { JobsBar } from "./jobs-bar.ts";
import type { JobsDrawer } from "./jobs-drawer.ts";

/**
 * Retry (the feature module `retry`, owner decisions 2026-12-21): the glyph at the start of a
 * failed or interrupted job's chip and row ("Retry <label>"), and a button on its outcome card.
 */
export const RETRY = "Retry";

/** A failed job's Retry on its chip of the jobs bar. */
export function retryOnChip(bar: JobsBar, label: string): Locator {
  return bar.button(label, RETRY);
}

/** A failed job's Retry on its row of the jobs list. */
export function retryOnRow(jobs: JobsDrawer, label: string): Locator {
  return jobs.action(label, RETRY);
}
