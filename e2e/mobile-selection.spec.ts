import { existsSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { clearJobs, clearUserData, resetWorkRoot, WORK_ROOT } from "./fixtures/work-root.ts";
import { FdashApp } from "./pages/fdash-app.ts";

/**
 * Brief 11.7 items 5, 6, 7 and 12 on a phone: long-press selection and ranges, taps that toggle in
 * selection mode, no tab swiping in selection mode, the bottom action bar, haptic feedback, and the
 * clipboard from the action bar.
 */

test.beforeEach(async ({ request }) => {
  await clearJobs(request);
  await clearUserData(request);
  resetWorkRoot();
});

async function openSrc(app: FdashApp): Promise<void> {
  await app.recordVibrations();
  await app.openSingle();
  await app.single.goTo("work:/src");
  await app.single.expectFolder("src");
}

test("long-press selects, taps toggle, a long-press on another item selects the range", async ({ page }) => {
  const app = new FdashApp(page);
  await openSrc(app);
  await app.single.expectActions(["New folder", "Sort and view", "More"]);

  await app.single.longPressRow("a.txt");
  await app.single.expectSelected(["a.txt"]);
  await app.expectVibrations(1);
  await app.single.expectActions(["Copy", "Cut", "Delete", "Rename", "More"]);

  // In selection mode a tap toggles.
  await app.single.tapRow("b.txt");
  await app.single.expectSelected(["a.txt", "b.txt"]);
  await app.single.expectActions(["Copy", "Cut", "Delete", "More"]);
  await app.single.tapRow("b.txt");
  await app.single.expectSelected(["a.txt"]);

  // A long-press on another item selects everything from the last item touched.
  await app.single.tapRow("a.txt");
  await app.single.expectSelected([]);
  await app.single.longPressRow("a.txt");
  await app.single.longPressRow("c.txt");
  await app.single.expectSelected(["a.txt", "b.txt", "c.txt"]);
  // Entering selection mode vibrated twice in total; extending it does not.
  await app.expectVibrations(2);

  // Escape (and the system back gesture) leaves selection mode.
  await app.press("Escape");
  await app.single.expectSelected([]);
  await app.single.expectActions(["New folder", "Sort and view", "More"]);
});

test("in selection mode swiping does not change tabs; a tap outside it opens a folder", async ({ page }) => {
  const app = new FdashApp(page);
  await app.openSingle();
  await app.single.goTo("work:/");
  await app.single.expectFolder("work");
  await app.single.newTab();
  await app.single.expectFolder("work");
  await app.single.longPressRow("src");
  await app.single.expectSelected(["src"]);
  await app.single.swipeRight();
  await expect(app.single.activeTab).toHaveAccessibleName("work");
  await expect(app.single.tabs).toHaveCount(3);
  await app.single.tapRow("src");
  await app.single.expectSelected([]);
  // Out of selection mode: a tap opens, and swiping turns pages again.
  await app.single.tapRow("src");
  await app.single.expectFolder("src");
  await app.single.swipeRight();
  await expect(app.single.activeTab).toHaveAccessibleName("work");
});

test("copies with the action bar and pastes into another folder", async ({ page }) => {
  const app = new FdashApp(page);
  await openSrc(app);
  await app.single.longPressRow("a.txt");
  await app.single.action("Copy");
  await app.clipboard.expectDrafts(["Copy: a.txt"]);
  // Copying ends selection mode; Paste shows while a draft exists.
  await app.single.expectSelected([]);
  await app.single.goTo("work:/dst");
  await app.single.expectFolder("dst");
  await app.single.expectActions(["New folder", "Paste", "Sort and view", "More"]);
  await app.single.action("Paste");
  await expect(app.single.row("a.txt")).toBeVisible();
  expect(existsSync(join(WORK_ROOT, "src", "a.txt"))).toBe(true);
});

test("Copy to from the More menu picks the target in the folder picker", async ({ page }) => {
  const app = new FdashApp(page);
  await openSrc(app);
  await app.single.longPressRow("b.txt");
  await app.single.action("More");
  await app.menus.choose("More actions", "Copy to folder");
  await app.picker.open("Copy to folder", "Roots", "work");
  await app.picker.openFolder("Copy to folder", "dst");
  await app.picker.choose("Copy to folder");
  await app.fileDialog.confirm("Copy");
  await app.fileDialog.expectClosed("Copy");
  await expect.poll(() => existsSync(join(WORK_ROOT, "dst", "b.txt"))).toBe(true);
});
