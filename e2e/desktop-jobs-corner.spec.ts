import { chmodSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "./fixtures/test.ts";
import { WORK_ROOT } from "./fixtures/work-root.ts";
import { FdashApp } from "./pages/fdash-app.ts";

/**
 * Outcomes at the bottom right of the desktop (owner decisions 2026-12-20 and 2026-12-21): a job
 * that finishes shows a short card in the corner; a card of a job that succeeded hides after a few
 * seconds, one of a failed job stays until dismissed. Running and not started jobs have no card
 * (the jobs bar shows them). While something is pending, the jobs bar above the function
 * keys has a chip per job and All jobs with its counts, which opens the jobs panel rising from the
 * bar, pinnable (owner decision 2026-12-21, replacing the corner indicator and the header's jobs
 * button).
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

test("a finished copy shows Done in the corner briefly", async ({ page }) => {
  const app = new FdashApp(page);
  await openWork(app);
  await app.jobs.expectNothingPending();
  await copy(app, "a.txt");
  const label = 'Copy "a.txt" to /work/dst';
  await app.jobs.expectCardAtCorner(label);
  await expect(app.jobs.card(label)).toContainText("Done");
  await expect(app.right.row("a.txt")).toBeVisible();
  await expect(app.jobs.card(label)).toBeHidden({ timeout: 10_000 });
  // The job stays listed in the panel.
  await app.jobs.open();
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
    // Well past the time a successful card stays.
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

  // All jobs opens and closes the panel above the bar.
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
