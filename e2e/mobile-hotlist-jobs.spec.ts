import { chmodSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "./fixtures/test.ts";
import { DEEP_PATH, LONG_FILE_NAME, WORK_ROOT, writeLongNames } from "./fixtures/work-root.ts";
import { FINGER } from "./pages/embedded-targets.ts";
import { FdashApp } from "./pages/fdash-app.ts";

/**
 * The bookmark hotlist and the jobs on a phone (owner decision 2026-12-20): the star next to the
 * path menu (⋮) opens the hotlist as a bottom sheet. While the jobs list holds something not
 * finished, the jobs bar above the action bar shows a chip per job and All jobs with its counts,
 * which opens the jobs panel above the status line (owner decision 2026-12-21, replacing the
 * progress strip, the jobs sheet and the header's jobs button).
 */

test("the star opens the hotlist as a sheet, adds the folder and opens a bookmark", async ({ page }) => {
  const app = new FdashApp(page);
  await app.openSingle();
  await app.single.goTo("/work/dst");
  await app.single.expectFolder("dst");
  const { hotlist } = app.single;
  await hotlist.expectStarred(false);
  await hotlist.open();
  await hotlist.expectSheet();
  await hotlist.expectItems(["Add current folder", "Manage bookmarks…"]);
  await hotlist.choose("Add current folder");
  await hotlist.expectStarred(true);

  await app.single.goTo("/work/src");
  await app.single.expectFolder("src");
  await hotlist.expectStarred(false);
  await hotlist.open();
  await hotlist.choose("/work/dst");
  await app.single.expectFolder("dst");
  await hotlist.expectStarred(true);
});

test("the jobs bar shows a waiting job above the action bar; All jobs opens them", async ({ page }) => {
  const app = new FdashApp(page);
  await app.openSingle();
  await app.single.goTo("/work/src");
  await app.single.expectFolder("src");
  await app.jobsBar.expectChips([]);
  // Pasting c.txt where one exists asks first; the job waits for the answer.
  await app.single.tapRowIcon("c.txt");
  await app.single.action("Copy to clipboard");
  await app.single.goTo("/work/dst");
  await app.single.expectFolder("dst");
  await app.single.action("Paste");
  await expect(app.conflict.dialog).toBeVisible();
  await app.press("Escape");

  // The paste used the draft up: its chip is the job waiting for the answer, nothing else waits.
  const label = 'Copy "c.txt" to /work/dst';
  await app.jobsBar.expectChips([label]);
  await app.jobsBar.expectAll("1 running", ["1"]);
  await app.single.checks.expectAboveStatusLine(app.jobsBar.region);
  await app.single.touch.tap(app.jobsBar.all);
  await app.jobs.expectPanelAboveStatusLine();
  await app.jobs.expectStatus(label, "Waiting for your answer");
});

test("All jobs counts what is pending and failed and opens the jobs, which never scroll sideways", async ({
  page,
}) => {
  writeLongNames();
  const app = new FdashApp(page);
  await app.openSingle();
  await app.single.goTo("/work/src");
  await app.single.expectFolder("src");
  await app.jobs.expectNothingPending();
  // A copy onto an existing file waits for the answer: the job stays active.
  await app.single.tapRowIcon("c.txt");
  await app.single.action("Copy to clipboard");
  await app.single.goTo("/work/dst");
  await app.single.expectFolder("dst");
  await app.single.action("Paste");
  await expect(app.conflict.dialog).toBeVisible();
  await app.press("Escape");
  await app.clipboard.expectDrafts([]);
  await app.jobsBar.expectAll("1 running", ["1"]);

  // A draft of a long name waits; started where nothing can be written, its copy fails.
  await app.showFolder(DEEP_PATH, "fifth-level-folder");
  await app.press("End", "Insert");
  await app.press("Control+c");
  await app.clipboard.expectDrafts([`Copy · ${LONG_FILE_NAME}`]);
  await app.jobsBar.expectAll("1 running, 1 waiting to start", ["2"]);
  const target = join(WORK_ROOT, "dst");
  await app.single.goTo("/work/dst");
  await app.single.expectFolder("dst");
  chmodSync(target, 0o555);
  try {
    await app.clipboard.start(`Copy · ${LONG_FILE_NAME}`);
    // Start used the draft up: the failed copy is that job.
    await app.jobsBar.expectAll("1 running, 1 failed", ["1", "1"]);
  } finally {
    chmodSync(target, 0o755);
  }
  // Another copy of it is copied again and waits beside the failed one.
  await app.showFolder(DEEP_PATH, "fifth-level-folder");
  await app.press("End", "Insert");
  await app.press("Control+c");
  await app.jobsBar.expectAll("1 running, 1 waiting to start, 1 failed", ["2", "1"]);
  await app.jobsBar.expectNoSidewaysScroll();

  await app.single.touch.tap(app.jobsBar.all);
  await app.jobs.expectPanelAboveStatusLine();
  await app.jobs.expectStatus(`Copy "${LONG_FILE_NAME}" to /work/dst`, "Failed");
  await app.jobs.expectRanToday(`Copy "${LONG_FILE_NAME}" to /work/dst`, "Failed");
  await app.jobs.expectNoSidewaysScroll();
  await expect(app.clipboard.startButton(`Copy · ${LONG_FILE_NAME}`)).toBeEnabled();
  await app.jobs.expectRowTargets(`Copy · ${LONG_FILE_NAME}`, "Start", "Discard", FINGER);
  await app.jobs.expectRowTargets(`Copy "${LONG_FILE_NAME}" to /work/dst`, "Retry", "Remove", FINGER);
});
