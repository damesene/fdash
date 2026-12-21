import { chmodSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "./fixtures/test.ts";
import { WORK_ROOT } from "./fixtures/work-root.ts";
import { FdashApp } from "./pages/fdash-app.ts";

/**
 * Jobs in the bottom-right corner (owner decision 2026-12-20): the indicator counts the running
 * jobs, the jobs panel rises from it and can be pinned open, and every job the user starts shows a
 * card above it; a card of a job that succeeded hides after a few seconds, one of a failed job
 * stays until dismissed. While the jobs list holds something that runs, waits or failed, the header
 * has a jobs button with its counts that opens the same panel (owner decision 2026-12-21).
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

test("a copy shows a card in the corner that hides by itself once it succeeded", async ({ page }) => {
  const app = new FdashApp(page);
  await openWork(app);
  await app.jobs.expectActiveCount(0);
  await copy(app, "a.txt");
  const label = 'Copy "a.txt" to /work/dst';
  await app.jobs.expectCardAtCorner(label);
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

test("the indicator counts the running jobs; the panel rises from the corner and can be pinned", async ({
  page,
}) => {
  const app = new FdashApp(page);
  await openWork(app);
  // A copy onto an existing file waits for an answer: it stays active.
  await copy(app, "c.txt");
  await expect(app.conflict.dialog).toBeVisible();
  await app.press("Escape");
  await app.jobs.expectActiveCount(1);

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

test("the header's jobs button shows while jobs run or failed, counts them and opens the panel", async ({
  page,
}) => {
  const app = new FdashApp(page);
  await openWork(app);
  await app.jobs.expectHeaderButton(null);
  await copy(app, "c.txt");
  await expect(app.conflict.dialog).toBeVisible();
  await app.press("Escape");
  await app.jobs.expectHeaderButton("1 running", ["1"]);

  // It opens and closes the panel in the corner, like the indicator.
  await app.jobs.headerButton.click();
  await expect(app.jobs.region).toBeVisible();
  await app.jobs.expectPanelAtCorner();
  await expect(app.jobs.headerButton).toHaveAttribute("aria-expanded", "true");
  await app.jobs.headerButton.click();
  await expect(app.jobs.region).toBeHidden();

  const target = join(WORK_ROOT, "dst");
  chmodSync(target, 0o555);
  try {
    await copy(app, "a.txt");
    await app.jobs.expectHeaderButton("1 running, 1 failed", ["1", "1"]);
  } finally {
    chmodSync(target, 0o755);
  }
  await app.jobs.headerButton.click();
  await app.jobs.run('Copy "a.txt" to /work/dst', "Remove");
  await app.jobs.expectGone('Copy "a.txt" to /work/dst');
  await app.jobs.expectHeaderButton("1 running", ["1"]);
});
