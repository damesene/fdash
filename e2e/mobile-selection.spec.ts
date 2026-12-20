import { existsSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "./fixtures/test.ts";
import { WORK_ROOT } from "./fixtures/work-root.ts";
import { FdashApp } from "./pages/fdash-app.ts";

/**
 * Brief 11.7 items 5, 6, 7 and 12 on a phone: long-press selection and ranges, taps that toggle in
 * selection mode, no tab swiping in selection mode, the bottom action bar, haptic feedback, and the
 * clipboard from the action bar.
 */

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

  // Escape leaves selection mode (the system back gesture too, see below).
  await app.press("Escape");
  await app.single.expectSelected([]);
  await app.single.expectActions(["New folder", "Sort and view", "More"]);
});

test("in selection mode swiping does not change tabs; a tap outside it opens a folder", async ({ page }) => {
  const app = new FdashApp(page);
  await app.openSingle();
  await app.single.goTo("media:/");
  await app.single.expectFolder("media");
  await app.single.newTab();
  await app.single.goTo("work:/");
  await app.single.expectFolder("work");
  await app.single.longPressRow("src");
  await app.single.expectSelected(["src"]);
  await app.single.swipeRight();
  await expect(app.single.activeTab).toHaveAccessibleName("work");
  await app.single.expectFolder("work");
  await app.single.expectSelected(["src"]);
  await expect(app.single.tabs).toHaveCount(3);
  await app.single.tapRow("src");
  await app.single.expectSelected([]);
  // Out of selection mode: a tap opens, and swiping turns pages again.
  await app.single.tapRow("src");
  await app.single.expectFolder("src");
  await app.single.swipeRight();
  await expect(app.single.activeTab).toHaveAccessibleName("media");
});

test("the system back gesture ends selection mode and leaves no history entry behind (W-11)", async ({
  page,
}) => {
  const app = new FdashApp(page);
  await openSrc(app);
  // Selection mode ended by Escape takes its history entry with it.
  await app.single.longPressRow("a.txt");
  await app.press("Escape");
  await app.single.expectSelected([]);
  await app.single.longPressRow("b.txt");
  await app.single.expectSelected(["b.txt"]);
  await app.goBack();
  await app.single.expectSelected([]);
  await app.expectInApp();
  await app.single.expectFolder("src");
  // Out of selection mode, back leaves the app as usual.
  await app.goBack();
  await app.expectLeftApp();
});

test("copies with the action bar and pastes into another folder", async ({ page }) => {
  const app = new FdashApp(page);
  await openSrc(app);
  await app.single.longPressRow("a.txt");
  await app.single.action("Copy");
  await app.clipboard.expectDrafts(["Copy: a.txt"]);
  await app.single.checks.expectTouchTargets(app.clipboard.buttons);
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
