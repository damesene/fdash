import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "./fixtures/test.ts";
import { WORK_ROOT } from "./fixtures/work-root.ts";
import { FdashApp } from "./pages/fdash-app.ts";

/**
 * Drag and drop with a finger (owner decision 2026-12-21): the drag stays in the list shown, folder
 * rows are targets, holding over another tab switches to it, and the drop menu at the drop point
 * asks "Copy here" or "Move here" unless the device setting "Drop on touch" says always. Every
 * result is checked on disk.
 */

const exists = (...parts: string[]) => existsSync(join(WORK_ROOT, ...parts));

test.beforeEach(() => {
  // src: a.txt, b.txt, c.txt and the folder inner; dst: c.txt and the folder box.
  mkdirSync(join(WORK_ROOT, "src", "inner"));
  mkdirSync(join(WORK_ROOT, "dst", "box"));
});

async function openSrc(app: FdashApp): Promise<void> {
  await app.openSingle();
  await app.single.goTo("/work/src");
  await app.single.expectFolder("src");
}

test("a selected file dragged onto a folder of the same list moves there with Move here", async ({
  page,
}) => {
  const app = new FdashApp(page);
  await openSrc(app);
  await app.single.tapRowIcon("a.txt");
  await app.touchDrag.toRow("a.txt", "inner", async () => {
    // The list stays in view; the folder under the finger is framed. The menu will ask, so the
    // image claims neither copy nor move (owner 2026-12-21).
    await app.single.expectDropTargetRow("inner");
    await expect(app.touchDrag.badge("Drop 1 item, then choose copy or move")).toBeVisible();
    await app.touchDrag.expectBadgeBesideFinger(
      "Drop 1 item, then choose copy or move",
      app.single.row("inner"),
    );
  });
  await app.touchDrag.expectMenu(["Copy here", "Move here", "Cancel"], "Copy here");
  await app.touchDrag.choose("Move here");
  await expect.poll(() => exists("src", "inner", "a.txt")).toBe(true);
  await expect.poll(() => exists("src", "a.txt")).toBe(false);

  // The next drop prefers the last choice; Copy here copies.
  await app.single.tapRowIcon("b.txt");
  await app.touchDrag.toRow("b.txt", "inner");
  await app.touchDrag.expectMenu(["Copy here", "Move here", "Cancel"], "Move here");
  await app.touchDrag.choose("Copy here");
  await expect.poll(() => exists("src", "inner", "b.txt")).toBe(true);
  expect(exists("src", "b.txt")).toBe(true);
});

test("Back closes the drop menu and nothing is copied or moved", async ({ page }) => {
  const app = new FdashApp(page);
  await openSrc(app);
  await app.single.tapRowIcon("a.txt");
  await app.touchDrag.toRow("a.txt", "inner");
  await expect(app.touchDrag.menu).toBeVisible();
  await app.touchDrag.dismiss();
  await app.single.expectFolder("src");
  expect(exists("src", "inner", "a.txt")).toBe(false);
  expect(exists("src", "a.txt")).toBe(true);
});

test("Cancel in the drop menu closes it and nothing is copied or moved", async ({ page }) => {
  const app = new FdashApp(page);
  await openSrc(app);
  await app.single.tapRowIcon("a.txt");
  await app.touchDrag.toRow("a.txt", "inner");
  await app.touchDrag.choose("Cancel");
  await app.single.expectFolder("src");
  expect(exists("src", "inner", "a.txt")).toBe(false);
  expect(exists("src", "a.txt")).toBe(true);
});

test("holding over another tab switches to it, and the drop goes onto a folder there", async ({ page }) => {
  const app = new FdashApp(page);
  await app.recordVibrations();
  await app.openSingle();
  await app.single.goTo("/work/dst");
  await app.single.expectFolder("dst");
  await app.single.newTab();
  await app.single.goTo("/work/src");
  await app.single.expectFolder("src");
  await app.single.tapRowIcon("a.txt");
  await app.touchDrag.viaTab("a.txt", "dst", "box", async () => {
    await expect(app.single.activeTab).toHaveAccessibleName("dst");
    await app.single.expectDropTargetRow("box");
  });
  await app.touchDrag.choose("Copy here");
  await expect.poll(() => exists("dst", "box", "a.txt")).toBe(true);
  expect(exists("src", "a.txt")).toBe(true);
  // Entering selection mode, the switch's tick and the drop.
  await app.expectVibrations(3);
});

test("a drop where the items already are is refused: the not-allowed image and no menu", async ({ page }) => {
  const app = new FdashApp(page);
  await openSrc(app);
  await app.single.tapRowIcon("a.txt");
  await app.touchDrag.toRow("a.txt", "b.txt", async () => {
    await expect(app.touchDrag.badge("Cannot drop here")).toBeVisible();
    await app.single.expectNoDropTargetRow();
  });
  await app.touchDrag.expectNoMenu();
  await app.single.expectSelected(["a.txt"]);
  expect(exists("src", "a.txt")).toBe(true);
});

test("the device setting Always copy skips the menu", async ({ page }) => {
  const app = new FdashApp(page);
  await openSrc(app);
  await app.openSettings();
  await app.settings.chooseTouchDrop("Always copy");
  await app.settings.save();
  await app.single.tapRowIcon("a.txt");
  await app.touchDrag.toRow("a.txt", "inner", async () => {
    // The setting decides, so the image says copy.
    await expect(app.touchDrag.badge("Copy 1 item")).toBeVisible();
  });
  await app.touchDrag.expectNoMenu();
  await expect.poll(() => exists("src", "inner", "a.txt")).toBe(true);
  expect(exists("src", "a.txt")).toBe(true);
});
