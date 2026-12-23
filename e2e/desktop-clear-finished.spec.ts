import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { setWritable } from "./fixtures/folder-access.ts";
import { expect, test } from "./fixtures/test.ts";
import { WORK_ROOT } from "./fixtures/work-root.ts";
import { clearFinishedButton, expectClearFinishedOnHeadingRow } from "./pages/clear-finished-button.ts";
import { FdashApp } from "./pages/fdash-app.ts";

/**
 * "Clear finished" with a mouse (the feature module `clear-finished`, owner decision 2026-12-21):
 * a button on the jobs list's heading row removes the done and cancelled jobs on the server; a
 * failed job stays. Disabled while there is nothing to remove.
 */
const FILE_MENU = "File actions";
const read = (path: string) => readFileSync(join(WORK_ROOT, path), "utf8");

async function openWork(app: FdashApp): Promise<void> {
  await app.open();
  await app.right.goTo("/work/dst");
  await app.right.expectFolder("dst");
  await app.left.goTo("/work/src");
  await app.left.expectFolder("src");
}

test("Clear finished on the heading row removes the done and cancelled jobs; a failed job stays", async ({
  page,
}) => {
  const app = new FdashApp(page);
  await openWork(app);
  const target = join(WORK_ROOT, "dst");
  const failed = 'Copy "a.txt" to /work/dst';
  const done = 'Copy "b.txt" to /work/dst';
  setWritable(target, false);
  try {
    await app.left.click("a.txt");
    await app.press("F5");
    await app.fileDialog.confirm("Copy");
    await app.fileDialog.expectClosed("Copy");
    await expect(app.jobsBar.details(failed)).toHaveAccessibleName(/: Failed/);
  } finally {
    setWritable(target, true);
  }
  await app.left.click("b.txt");
  await app.press("F5");
  await app.fileDialog.confirm("Copy");
  await app.fileDialog.expectClosed("Copy");
  await expect.poll(() => (existsSync(join(WORK_ROOT, "dst/b.txt")) ? read("dst/b.txt") : null)).toBe("B");
  await app.left.click("a.txt");
  await app.left.list.press("Shift+F10");
  await app.menus.choose(FILE_MENU, "Slow task");
  await app.jobsBar.button("Slow demo task", "Cancel").click();

  await app.jobs.open();
  await app.jobs.expectRows("Pending", [failed]);
  await app.jobs.expectRows("Finished", ["Slow demo task", done]);
  await app.jobs.expectStatus("Slow demo task", "Cancelled");
  await app.jobs.expectStatus(done, "Done");
  await expectClearFinishedOnHeadingRow(app.jobs);

  await clearFinishedButton(app.jobs).click();
  await app.jobs.expectRows("Finished", []);
  await app.jobs.expectRows("Pending", [failed]);
  await expect(clearFinishedButton(app.jobs)).toBeDisabled();
  // Cleared on the server: a reload lists only the failed job.
  await app.reload();
  await app.jobs.open();
  await app.jobs.expectRows("Pending", [failed]);
  await app.jobs.expectRows("Finished", []);
  await app.jobs.run(failed, "Remove");
  await expect(app.jobs.region).toContainText("No jobs.");
  await app.jobs.expectNothingPending();
});
