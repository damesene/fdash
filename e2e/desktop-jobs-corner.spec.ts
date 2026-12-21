import { chmodSync, existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "./fixtures/test.ts";
import { WORK_ROOT } from "./fixtures/work-root.ts";
import { FdashApp } from "./pages/fdash-app.ts";

/**
 * Outcomes at the bottom right of the desktop (owner decisions 2026-12-20 and 2026-12-21): a job
 * that ends well keeps its chip on the jobs bar for 3 s, filled and "Done", then the chip leaves;
 * it gets no card. A failed job's card stays in the corner until dismissed. Running and not started
 * jobs have no card (the jobs row shows them). While something is pending, the jobs row above the
 * status lines spans both panels with a chip per job; All jobs with its counts sits at the end of
 * the right status line, always, and opens the jobs panel rising from the row (or the status
 * lines), pinnable. The app's messages show in a band over both status lines up to All jobs, not
 * in the header (owner decisions 2026-12-21).
 */

async function openWork(app: FdashApp): Promise<void> {
  await app.open();
  await app.right.goTo("/work/dst");
  await app.right.expectFolder("dst");
  await app.left.goTo("/work/src");
  await app.left.expectFolder("src");
}

async function copy(app: FdashApp, name: string): Promise<void> {
  await app.left.click(name);
  await app.press("F5");
  await app.fileDialog.confirm("Copy");
  await app.fileDialog.expectClosed("Copy");
}

test("a finished copy lingers on the jobs bar as done for 3 s, then leaves; no card in the corner", async ({
  page,
}) => {
  const app = new FdashApp(page);
  await app.controlTime();
  await openWork(app);
  await app.jobs.expectNothingPending();
  // The page's clock stands still from here: the chip leaves only when the test moves it on.
  await app.stopTime();
  await copy(app, "a.txt");
  const label = 'Copy "a.txt" to /work/dst';
  await expect.poll(() => existsSync(join(WORK_ROOT, "dst/a.txt"))).toBe(true);
  await app.jobsBar.expectDone(label, () => app.passTime(50));
  await expect(app.jobs.cards).toBeHidden();
  await app.passTime(2_000);
  await app.jobsBar.expectDone(label);
  await app.passTime(1_500);
  await app.jobsBar.expectChips([]);
  await expect(app.jobs.cards).toBeHidden();
  // The job stays listed in the panel, among the finished ones.
  await app.jobs.open();
  await app.jobs.expectRows("Finished", [label]);
  await app.jobs.expectStatus(label, "Done");
});

test("a failed job's card stays until it is dismissed", async ({ page }) => {
  const app = new FdashApp(page);
  await app.controlTime();
  await openWork(app);
  const target = join(WORK_ROOT, "dst");
  chmodSync(target, 0o555);
  try {
    await copy(app, "a.txt");
    const label = 'Copy "a.txt" to /work/dst';
    await expect(app.jobs.card(label)).toContainText("Failed");
    await app.jobs.expectCardAtCorner(label);
    // Well past the time a finished chip lingers.
    await app.passTime(10_000);
    await expect(app.jobs.card(label)).toBeVisible();
    await app.jobs.dismissCard(label);
    await app.jobs.open();
    await app.jobs.expectStatus(label, "Failed");
  } finally {
    chmodSync(target, 0o755);
  }
});

test("All jobs counts the pending jobs; the panel rises from the jobs bar and can be pinned", async ({
  page,
}) => {
  const app = new FdashApp(page);
  await openWork(app);
  // A copy onto an existing file waits for an answer: it stays active.
  await copy(app, "c.txt");
  await expect(app.conflict.dialog).toBeVisible();
  await app.press("Escape");
  await app.jobsBar.expectAll("1 running", ["1"]);
  // A job that has not finished has no card in the corner, only its chip.
  await expect(app.jobs.card('Copy "c.txt" to /work/dst')).toBeHidden();
  await expect(app.jobs.cards).toBeHidden();

  await app.jobs.toggle.click();
  await expect(app.jobs.region).toBeVisible();
  await app.jobs.expectPanelAtCorner();
  await app.jobs.expectToggleControlsDrawer();
  // A click elsewhere closes it.
  await app.left.click("a.txt");
  await expect(app.jobs.region).toBeHidden();

  // Pinned, it stays open while the user works in the panels; Alt+J still toggles it.
  await app.jobs.toggle.click();
  await app.jobs.togglePin();
  await app.left.click("b.txt");
  await app.press("ArrowDown", "Escape");
  await expect(app.jobs.region).toBeVisible();
  await app.press("Alt+j");
  await expect(app.jobs.region).toBeHidden();
  await app.press("Alt+j");
  await expect(app.jobs.region).toBeVisible();
});

test("the jobs bar shows while jobs run or failed, counts them and opens the panel", async ({ page }) => {
  const app = new FdashApp(page);
  await openWork(app);
  await app.jobs.expectNothingPending();
  await copy(app, "c.txt");
  await expect(app.conflict.dialog).toBeVisible();
  await app.press("Escape");
  await app.jobsBar.expectAll("1 running", ["1"]);
  await app.jobsBar.expectAcrossPanels();

  // All jobs opens and closes the panel above the row.
  await app.jobs.toggle.click();
  await expect(app.jobs.region).toBeVisible();
  await app.jobs.expectPanelAtCorner();
  await expect(app.jobs.toggle).toHaveAttribute("aria-expanded", "true");
  await app.jobs.toggle.click();
  await expect(app.jobs.region).toBeHidden();

  const target = join(WORK_ROOT, "dst");
  chmodSync(target, 0o555);
  try {
    await copy(app, "a.txt");
    await app.jobsBar.expectAll("1 running, 1 failed", ["1", "1"]);
  } finally {
    chmodSync(target, 0o755);
  }
  await app.jobs.toggle.click();
  await app.jobs.run('Copy "a.txt" to /work/dst', "Remove");
  await app.jobs.expectGone('Copy "a.txt" to /work/dst');
  await app.jobsBar.expectAll("1 running", ["1"]);
});

test("All jobs ends the right status line, always; the messages band runs up to it; an error opens the jobs, its X dismisses it", async ({
  page,
}) => {
  const app = new FdashApp(page);
  await openWork(app);
  await app.messages.expectNoneInHeader();
  // Nothing pending: no jobs row, All jobs still there; the panel rises from the status lines.
  await app.jobs.expectNothingPending();
  await expect(app.jobsBar.all).toBeVisible();
  await app.jobs.toggle.click();
  await app.jobs.expectPanelAtCorner();
  await app.jobs.toggle.click();
  await expect(app.jobs.region).toBeHidden();

  // An info message goes after 5 s.
  await app.left.click("b.txt");
  await app.press("Control+c");
  await expect(app.notice).toHaveText("Copied 1 item to the clipboard.");
  await app.messages.expectBandSpan();
  await app.messages.expectNone();

  const target = join(WORK_ROOT, "dst");
  chmodSync(target, 0o555);
  try {
    await copy(app, "a.txt");
    await expect(app.messages.error).toHaveText(/^Failed: Copy "a.txt" to \/work\/dst/);
    // An error stays; a click on it opens the jobs with the failed one and dismisses it.
    await app.messages.error.click();
    await expect(app.jobs.region).toBeVisible();
    await app.jobs.expectStatus('Copy "a.txt" to /work/dst', "Failed");
    await app.messages.expectNone(1000);
    await app.jobs.toggle.click();
    await copy(app, "b.txt");
    await expect(app.messages.error).toHaveText(/^Failed: Copy "b.txt" to \/work\/dst/);
    await app.messages.expectBandSpan();
    await app.messages.expectDismissAtBandEnd();
  } finally {
    chmodSync(target, 0o755);
  }
  await app.messages.dismissButton.click();
  await app.messages.expectNone(1000);
  await expect(app.jobs.region).toBeHidden();
});

test("the panel's heading row with Clear finished stays put while its jobs scroll; at most about 60 % high", async ({
  page,
}) => {
  const name = (index: number) => `f${String(index).padStart(2, "0")}.txt`;
  for (let index = 1; index <= 14; index += 1) writeFileSync(join(WORK_ROOT, "src", name(index)), "F");
  const app = new FdashApp(page);
  await openWork(app);
  for (let index = 1; index <= 14; index += 1) {
    await app.left.click(name(index));
    await app.press("F8");
    await app.fileDialog.confirm("Delete");
    await app.fileDialog.expectClosed("Delete");
    await expect(app.left.row(name(index))).toBeHidden();
  }
  await app.jobs.open();
  await app.jobs.expectPanelAtCorner();
  await app.jobs.expectHeightAtMost(0.6);
  await app.jobs.expectClearFinishedOnHeadingRow();
  await app.jobs.expectHeadingStaysWhileScrolling(`Delete "${name(14)}"`, `Delete "${name(1)}"`);
  await app.jobs.closeFromBar();
});
