import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "./fixtures/test.ts";
import { WORK_ROOT } from "./fixtures/work-root.ts";
import { FdashApp } from "./pages/fdash-app.ts";

/**
 * The jobs panel on a phone (owner decision 2026-12-21, replacing the jobs sheet): the same
 * non-modal panel as on a desktop, rising from the top of the jobs row (or of the status line)
 * across the screen, at most about 60 % of it high, so the status line and its Jobs button stay
 * in view and the button closes the list again; Escape and the back gesture close it too. Its
 * heading row ("Jobs" and "Clear finished" at the end) stays put while the jobs below scroll.
 */
const FINISHED = 12;
const name = (index: number) => `f${String(index).padStart(2, "0")}.txt`;

async function openWithJobs(app: FdashApp): Promise<void> {
  for (let index = 1; index <= FINISHED; index += 1) {
    writeFileSync(join(WORK_ROOT, "src", name(index)), "F");
  }
  await app.openSingle();
  await app.single.goTo("/work/src");
  await app.single.expectFolder("src");
  // Finished jobs: a delete of one file each, newest first in the list.
  for (let index = 1; index <= FINISHED; index += 1) {
    await app.single.tapRowIcon(name(index));
    await app.single.action("Delete");
    await app.fileDialog.confirm("Delete");
    await app.fileDialog.expectClosed("Delete");
    await expect(app.single.row(name(index))).toBeHidden();
  }
  // A job waiting to start: a clipboard draft.
  await app.single.longPressRow("a.txt");
  await app.single.action("Copy to clipboard");
  await app.jobsBar.expectChips(["Copy · a.txt"]);
}

test("the panel rises above the status line, at most about 60 % high, with Clear finished on its heading row", async ({
  page,
}) => {
  const app = new FdashApp(page);
  await openWithJobs(app);
  await app.single.touch.tap(app.jobs.toggle);
  await expect(app.jobs.region).toBeVisible();
  await app.jobs.expectPanelAboveStatusLine();
  await app.jobs.expectHeightAtMost(0.6);
  await app.jobs.expectClearFinishedOnHeadingRow();
  await app.jobs.expectToggleControlsDrawer();
  await expect(app.jobs.toggle).toHaveAttribute("aria-expanded", "true");
  await app.jobs.expectNoSidewaysScroll();

  // Scrolling the long list keeps the heading row and Clear finished in place.
  await app.jobs.expectHeadingStaysWhileScrolling("Copy · a.txt", `Delete "${name(1)}"`);

  // A tap on the Jobs button, still in view, closes the list again.
  await app.single.touch.tap(app.jobs.toggle);
  await expect(app.jobs.region).toBeHidden();
  await expect(app.jobs.toggle).toHaveAttribute("aria-expanded", "false");
  await app.expectNoPageOverflow();
});

test("Escape and the back gesture close the panel; Back then does not leave the folder", async ({ page }) => {
  const app = new FdashApp(page);
  await app.openSingle();
  await app.single.goTo("/work/src");
  await app.single.expectFolder("src");
  await app.single.goTo("/work/dst");
  await app.single.expectFolder("dst");

  await app.single.touch.tap(app.jobs.toggle);
  await expect(app.jobs.region).toBeVisible();
  await app.jobs.expectPanelAboveStatusLine();
  await app.jobs.closeWithEscape();

  await app.single.touch.tap(app.jobs.toggle);
  await expect(app.jobs.region).toBeVisible();
  await app.goBack();
  await expect(app.jobs.region).toBeHidden();
  await app.single.expectFolder("dst");

  // Closed with its button, the panel leaves no Back entry behind: Back goes to the folder before.
  await app.single.touch.tap(app.jobs.toggle);
  await expect(app.jobs.region).toBeVisible();
  await app.single.touch.tap(app.jobs.toggle);
  await expect(app.jobs.region).toBeHidden();
  await app.goBack();
  await app.single.expectFolder("src");
});
