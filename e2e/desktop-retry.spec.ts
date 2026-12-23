import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { setWritable } from "./fixtures/folder-access.ts";
import { expect, test } from "./fixtures/test.ts";
import { WORK_ROOT } from "./fixtures/work-root.ts";
import { FdashApp } from "./pages/fdash-app.ts";
import { RETRY, retryOnChip, retryOnRow } from "./pages/retry-jobs.ts";

/**
 * Retry with a mouse (the feature module `retry`, owner decisions 2026-12-21): a failed job's
 * chip and row lead with Retry; it runs the job's plan again as a new job, and the failed one stays
 * in the history.
 */
const read = (path: string) => readFileSync(join(WORK_ROOT, path), "utf8");

test("a failed job's Retry runs its plan again as a new job once the cause is fixed", async ({ page }) => {
  const app = new FdashApp(page);
  await app.open();
  await app.right.goTo("/work/dst");
  await app.right.expectFolder("dst");
  await app.left.goTo("/work/src");
  await app.left.expectFolder("src");
  const target = join(WORK_ROOT, "dst");
  const label = 'Copy "a.txt" to /work/dst';
  setWritable(target, false);
  try {
    await app.left.click("a.txt");
    await app.press("F5");
    await app.fileDialog.confirm("Copy");
    await app.fileDialog.expectClosed("Copy");
    await expect(app.jobsBar.details(label)).toHaveAccessibleName(/: Failed/);
    await app.jobsBar.expectTargets(label, RETRY, "Remove");
    // The row looks like its chip: Retry at its start, Remove at its end.
    await app.jobs.open();
    await expect(retryOnRow(app.jobs, label)).toBeVisible();
    await expect(app.jobs.action(label, "Remove")).toBeVisible();
    await app.jobs.close();
  } finally {
    setWritable(target, true);
  }
  await retryOnChip(app.jobsBar, label).click();
  // The failed chip leaves at once, possibly before the new job has written the file.
  await expect.poll(() => (existsSync(join(WORK_ROOT, "dst/a.txt")) ? read("dst/a.txt") : null)).toBe("A");
  await app.jobsBar.expectChips([]);
  // The failed job stays in the history with its error, next to the retry that worked.
  await app.jobs.open();
  await app.jobs.expectStatuses(label, [/Failed: .*; retried/, /Done/]);
});
