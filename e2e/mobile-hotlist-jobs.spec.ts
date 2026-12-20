import { expect, test } from "./fixtures/test.ts";
import { FdashApp } from "./pages/fdash-app.ts";

/**
 * The bookmark hotlist and the jobs on a phone (owner decision 2026-12-20): the star next to the
 * path menu (⋮) opens the hotlist as a bottom sheet; while jobs run, a thin progress strip above
 * the action bar shows them, and a tap on it opens the jobs as a sheet.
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
