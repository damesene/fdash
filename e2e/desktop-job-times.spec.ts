import { join } from "node:path";
import { setWritable } from "./fixtures/folder-access.ts";
import { expect, test } from "./fixtures/test.ts";
import { WORK_ROOT } from "./fixtures/work-root.ts";
import { FdashApp } from "./pages/fdash-app.ts";
import { expectRanToday } from "./pages/job-times-rows.ts";

/**
 * Job times (the feature module `job-times`, owner decision 2026-12-21): a row of the jobs list
 * says when its job ran after its state: a finished or failed job when it ended.
 */

/** Copies a file of `/work/src` (left) to `/work/dst` (right) with F5. */
async function copy(app: FdashApp, name: string): Promise<void> {
  await app.left.click(name);
  await app.press("F5");
  await app.fileDialog.confirm("Copy");
  await app.fileDialog.expectClosed("Copy");
}

test("a done row and a failed row say when their jobs ran", async ({ page }) => {
  const app = new FdashApp(page);
  await app.open();
  await app.right.goTo("/work/dst");
  await app.right.expectFolder("dst");
  await app.left.goTo("/work/src");
  await app.left.expectFolder("src");
  await copy(app, "a.txt");
  await expect(app.right.row("a.txt")).toBeVisible();
  // Where nothing can be written, the next copy fails.
  const target = join(WORK_ROOT, "dst");
  setWritable(target, false);
  try {
    await copy(app, "b.txt");
    await expect(app.jobsBar.details('Copy "b.txt" to /work/dst')).toHaveAccessibleName(/: Failed/);
  } finally {
    setWritable(target, true);
  }
  await app.jobs.open();
  await expectRanToday(app.jobs, 'Copy "a.txt" to /work/dst', "Done");
  await expectRanToday(app.jobs, 'Copy "b.txt" to /work/dst', "Failed");
});
