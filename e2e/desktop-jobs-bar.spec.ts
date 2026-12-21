import { chmodSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "./fixtures/test.ts";
import { WORK_ROOT } from "./fixtures/work-root.ts";
import { FdashApp } from "./pages/fdash-app.ts";

/**
 * The jobs bar with a mouse (owner decision 2026-12-21): above the function keys while something is
 * not finished, a chip per job, newest on the left; Start on a draft's chip pastes where the active
 * tab is, X discards, cancels or removes, the label opens the job in the jobs panel; finished jobs
 * leave the bar. The glyphs' targets lie inside the chip.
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

test("a draft's chip starts it where the active tab is, newest first; finished jobs leave the bar", async ({
  page,
}) => {
  const app = new FdashApp(page);
  await openWork(app);
  await app.jobsBar.expectChips([]);
  await app.left.click("a.txt");
  await app.press("Control+c");
  await app.left.click("b.txt");
  await app.press("Control+c");
  await app.clipboard.choose("New clipboard");
  await app.jobsBar.expectChips(["Copy · b.txt", "Copy · a.txt"]);
  await app.jobsBar.expectAll("2 waiting to start", ["2"]);
  await app.jobsBar.expectTargets("Copy · a.txt", "Start", "Discard");
  await app.jobsBar.expectNoSidewaysScroll();

  // Start pastes into the folder of the active tab: the waiting job itself becomes the copy (the
  // same chip and id), which finishes and leaves; the other draft still waits.
  const [, waiting] = await app.jobsBar.chipJobIds();
  await app.right.click("c.txt");
  await app.jobsBar.button("Copy · a.txt", "Start").click();
  await expect(app.right.row("a.txt")).toBeVisible();
  expect(read("dst/a.txt")).toBe("A");
  await app.jobsBar.expectChips(["Copy · b.txt"]);
  expect(await app.jobsBar.chipJobIds()).not.toContain(waiting);

  // The label opens the job in the jobs panel.
  await app.jobsBar.details("Copy · b.txt").click();
  await expect(app.jobs.region).toBeVisible();
  await app.jobs.expectCurrent("Copy · b.txt");
  await app.jobs.close();

  // A click at the chip's very edge still hits Start.
  await app.left.goTo("/work/dst");
  await app.left.expectFolder("dst");
  await app.jobsBar.pressFromStart("Copy · b.txt", 1, false);
  await expect(app.left.row("b.txt")).toBeVisible();
  await app.jobsBar.expectChips([]);

  // X discards a draft.
  await app.left.click("c.txt");
  await app.press("Control+c");
  await app.jobsBar.expectChips(["Copy · c.txt"]);
  await app.jobsBar.button("Copy · c.txt", "Discard").click();
  await app.jobsBar.expectChips([]);
});

test("a running job's chip fills with its progress and its X cancels it", async ({ page }) => {
  const app = new FdashApp(page);
  await openWork(app);
  await app.left.click("a.txt");
  await app.left.list.press("Shift+F10");
  await app.menus.choose(FILE_MENU, "Slow task");
  await expect(app.jobsBar.progress("Slow demo task")).toHaveAttribute("aria-valuenow", /^(0|25|50)$/);
  await app.jobsBar.button("Slow demo task", "Cancel").click();
  await app.jobsBar.expectChips([]);
  await app.jobs.open();
  await app.jobs.expectStatus("Slow demo task", "Cancelled");
});

test("a failed job's chip stays until its X removes it", async ({ page }) => {
  const app = new FdashApp(page);
  await openWork(app);
  const target = join(WORK_ROOT, "dst");
  const label = 'Copy "a.txt" to /work/dst';
  chmodSync(target, 0o555);
  try {
    await app.left.click("a.txt");
    await app.press("F5");
    await app.fileDialog.confirm("Copy");
    await app.fileDialog.expectClosed("Copy");
    await expect(app.jobsBar.details(label)).toHaveAccessibleName(/: Failed/);
  } finally {
    chmodSync(target, 0o755);
  }
  await app.jobsBar.expectAll("1 failed", ["1"]);
  await app.jobsBar.button(label, "Remove").click();
  await app.jobsBar.expectChips([]);
});

test("a failed job's Retry runs its plan again as a new job once the cause is fixed", async ({ page }) => {
  const app = new FdashApp(page);
  await openWork(app);
  const target = join(WORK_ROOT, "dst");
  const label = 'Copy "a.txt" to /work/dst';
  chmodSync(target, 0o555);
  try {
    await app.left.click("a.txt");
    await app.press("F5");
    await app.fileDialog.confirm("Copy");
    await app.fileDialog.expectClosed("Copy");
    await expect(app.jobsBar.details(label)).toHaveAccessibleName(/: Failed/);
    await app.jobsBar.expectTargets(label, "Retry", "Remove");
  } finally {
    chmodSync(target, 0o755);
  }
  await app.jobsBar.button(label, "Retry").click();
  // The failed chip leaves at once, possibly before the new job has written the file.
  await expect.poll(() => (existsSync(join(WORK_ROOT, "dst/a.txt")) ? read("dst/a.txt") : null)).toBe("A");
  await app.jobsBar.expectChips([]);
  // The failed job stays in the history with its error, next to the retry that worked.
  await app.jobs.open();
  await app.jobs.expectStatuses(label, [/Failed: .*; retried/, /Done/]);
});

test("Clear finished removes the done and cancelled jobs from the list; a failed job stays with Retry", async ({
  page,
}) => {
  const app = new FdashApp(page);
  await openWork(app);
  const target = join(WORK_ROOT, "dst");
  const failed = 'Copy "a.txt" to /work/dst';
  const done = 'Copy "b.txt" to /work/dst';
  chmodSync(target, 0o555);
  try {
    await app.left.click("a.txt");
    await app.press("F5");
    await app.fileDialog.confirm("Copy");
    await app.fileDialog.expectClosed("Copy");
    await expect(app.jobsBar.details(failed)).toHaveAccessibleName(/: Failed/);
  } finally {
    chmodSync(target, 0o755);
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

  // A row looks like its chip: the failed one has Retry at its start and Remove at its end.
  await app.jobs.open();
  await app.jobs.expectRows("Pending", [failed]);
  await app.jobs.expectRows("Finished", ["Slow demo task", done]);
  await expect(app.jobs.action(failed, "Retry")).toBeVisible();
  await expect(app.jobs.action(failed, "Remove")).toBeVisible();
  await app.jobs.expectStatus("Slow demo task", "Cancelled");
  await app.jobs.expectStatus(done, "Done");

  await app.jobs.clearFinished.click();
  await app.jobs.expectRows("Finished", []);
  await app.jobs.expectRows("Pending", [failed]);
  await expect(app.jobs.clearFinished).toBeDisabled();
  // Cleared on the server: a reload lists only the failed job.
  await app.reload();
  await app.jobs.open();
  await app.jobs.expectRows("Pending", [failed]);
  await app.jobs.expectRows("Finished", []);
  await app.jobs.run(failed, "Remove");
  await expect(app.jobs.region).toContainText("No jobs.");
  await app.jobs.expectNothingPending();
});
