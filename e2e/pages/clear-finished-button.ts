import { expect, type Locator } from "@playwright/test";
import type { JobsDrawer } from "./jobs-drawer.ts";

/**
 * "Clear finished" (the feature module `clear-finished`, owner decision 2026-12-21): a button on
 * the jobs list's heading row that removes the done and cancelled jobs; failed jobs stay.
 */
export function clearFinishedButton(jobs: JobsDrawer): Locator {
  return jobs.region.getByRole("button", { name: "Clear finished", exact: true });
}

/**
 * "Clear finished" lies on the heading row: in the same vertical band as the "Jobs" heading and at
 * the row's right end (followed only by the desktop's "Keep open"), not on a row of its own.
 */
export async function expectClearFinishedOnHeadingRow(jobs: JobsDrawer): Promise<void> {
  const heading = await jobs.heading.boundingBox();
  const clear = await clearFinishedButton(jobs).boundingBox();
  const panel = await jobs.region.boundingBox();
  if (heading === null || clear === null || panel === null) throw new Error("The heading row is not shown");
  const middle = (box: { y: number; height: number }) => box.y + box.height / 2;
  expect(Math.abs(middle(clear) - middle(heading)), "the same vertical band").toBeLessThan(
    Math.max(clear.height, heading.height) / 2,
  );
  expect(clear.x, "after the heading").toBeGreaterThan(heading.x);
  const pin = jobs.region.getByRole("button", { name: "Keep open", exact: true });
  const end = (await pin.isVisible()) ? await pin.boundingBox() : clear;
  if (end === null) throw new Error("The heading row's last control is not shown");
  expect(Math.abs(middle(end) - middle(heading)), "the pin on the same row").toBeLessThan(
    Math.max(end.height, heading.height) / 2,
  );
  expect(end.x, "the pin follows Clear finished").toBeGreaterThanOrEqual(clear.x);
  expect(panel.x + panel.width - (end.x + end.width), "at the row's right end").toBeLessThan(24);
}
