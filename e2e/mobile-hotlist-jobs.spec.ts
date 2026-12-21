import { chmodSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "./fixtures/test.ts";
import { DEEP_PATH, LONG_FILE_NAME, WORK_ROOT, writeLongNames } from "./fixtures/work-root.ts";
import { FdashApp } from "./pages/fdash-app.ts";

/**
 * The bookmark hotlist and the jobs on a phone (owner decision 2026-12-20): the star next to the
 * path menu (⋮) opens the hotlist as a bottom sheet; while jobs run, a thin progress strip above
 * the action bar shows them, and a tap on it opens the jobs as a sheet. While the jobs list holds
 * something that runs, waits or failed, the header has a jobs button with its counts (owner
 * decision 2026-12-21).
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

test("a progress strip shows running jobs above the action bar and opens them", async ({ page }) => {
  const app = new FdashApp(page);
  await app.openSingle();
  await app.single.goTo("/work/src");
  await app.single.expectFolder("src");
  await expect(app.jobs.strip).toBeHidden();
  // Pasting c.txt where one exists asks first; the job waits for the answer.
  await app.single.tapRowIcon("c.txt");
  await app.single.action("Copy to clipboard");
  await app.single.goTo("/work/dst");
  await app.single.expectFolder("dst");
  await app.single.action("Paste");
  await expect(app.conflict.dialog).toBeVisible();
  await app.press("Escape");

  await app.jobs.expectActiveCount(1);
  await app.single.checks.expectAboveActionBar(app.jobs.strip);
  await app.single.touch.tap(app.jobs.strip);
  await expect(app.jobs.sheet).toBeVisible();
  await app.jobs.expectStatus('Copy "c.txt" to /work/dst', "Waiting for your answer");
});

test("the header's jobs button counts what is there and opens the jobs, which never scroll sideways", async ({
  page,
}) => {
  writeLongNames();
  const app = new FdashApp(page);
  await app.openSingle();
  await app.single.goTo("/work/src");
  await app.single.expectFolder("src");
  await app.jobs.expectHeaderButton(null);
  // A copy onto an existing file waits for the answer: the job stays active.
  await app.single.tapRowIcon("c.txt");
  await app.single.action("Copy to clipboard");
  await app.single.goTo("/work/dst");
  await app.single.expectFolder("dst");
  await app.single.action("Paste");
  await expect(app.conflict.dialog).toBeVisible();
  await app.press("Escape");
  await app.clipboard.discard("Copy · c.txt");
  await app.jobs.expectHeaderButton("1 running", ["1"]);

  // A draft of a long name waits; started where nothing can be written, its copy fails.
  await app.showFolder(DEEP_PATH, "fifth-level-folder");
  await app.press("End", "Insert");
  await app.press("Control+c");
  await app.clipboard.expectDrafts([`Copy · ${LONG_FILE_NAME}`]);
  await app.jobs.expectHeaderButton("1 running, 1 waiting to paste", ["2"]);
  const target = join(WORK_ROOT, "dst");
  await app.single.goTo("/work/dst");
  await app.single.expectFolder("dst");
  chmodSync(target, 0o555);
  try {
    await app.clipboard.start(`Copy · ${LONG_FILE_NAME}`);
    await app.jobs.expectHeaderButton("1 running, 1 waiting to paste, 1 failed", ["2", "1"]);
  } finally {
    chmodSync(target, 0o755);
  }

  await app.single.touch.tap(app.jobs.headerButton);
  await expect(app.jobs.sheet).toBeVisible();
  await app.jobs.expectStatus(`Copy "${LONG_FILE_NAME}" to /work/dst`, "Failed");
  await app.jobs.expectNoSidewaysScroll();
  await expect(app.clipboard.startButton(`Copy · ${LONG_FILE_NAME}`)).toBeEnabled();
  await app.single.checks.expectTouchTargets(app.clipboard.buttons);
});
