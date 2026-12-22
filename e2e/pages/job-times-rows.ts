import { expect } from "@playwright/test";
import type { JobsDrawer } from "./jobs-drawer.ts";

/**
 * Job times (the feature module `job-times`, owner decision 2026-12-21): a row of the jobs list
 * says when its job ran after its state, the time alone for today in the browser's locale
 * ("Done · 4:42 PM" in en-US); `status` is how the state starts ("Failed" for "Failed: Permission
 * denied.").
 */
export async function expectRanToday(
  jobs: JobsDrawer,
  label: string | RegExp,
  status: string,
): Promise<void> {
  const escaped = status.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  await expect(jobs.job(label)).toContainText(new RegExp(`${escaped}[^·]* · \\d{1,2}:\\d{2}( [AP]M)?`));
}
