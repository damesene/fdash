import { expect, test } from "./fixtures/test.ts";
import { writeZip } from "./fixtures/zip-file.ts";
import { FdashApp } from "./pages/fdash-app.ts";

/**
 * The "Action bar" settings page with a mouse (owner decision 2026-12-20): the phone's action bar
 * lists are reordered by dragging a row's grip; a narrow window (the single layout) shows the bar
 * in the new order.
 */

test("a mouse drags Sort to the top of the browsing list and the narrow window's bar follows", async ({
  page,
}) => {
  const app = new FdashApp(page);
  await app.open();
  await app.openSettings();
  await app.settings.openActionBar();
  await expect(app.actionBarSettings.dialog).toBeVisible();
  const before = await app.actionBarSettings.items("While browsing");
  expect(before[3]).toBe("Sort");
  // A wide window shows every item as an icon: the marker follows the last row.
  await app.actionBarSettings.expectMarkerAfter("While browsing", before.at(-1) ?? "");

  await app.actionBarSettings.dragWithMouse("While browsing", "Sort", before[0] ?? "");
  await expect
    .poll(() => app.actionBarSettings.items("While browsing"))
    .toEqual(["Sort", ...before.slice(0, 3), ...before.slice(4)]);
  await app.actionBarSettings.save();
  await app.settings.cancel();

  await app.resizeTo(412);
  await app.single.expectFirstAction("Sort");
});

test("a plugin command added to the selection list shows on a zip only, with the plugin badge, and runs", async ({
  page,
}) => {
  writeZip("src", "docs.zip", { "readme.txt": "R" });
  const app = new FdashApp(page);
  await app.open();
  await app.openSettings();
  await app.settings.openActionBar();
  await app.actionBarSettings.addPluginCommand("In selection mode", "Unpack here");
  await app.actionBarSettings.expectPluginBadge("In selection mode", "Unpack here");
  await app.actionBarSettings.moveToTop("In selection mode", "Unpack here");
  await app.actionBarSettings.save();
  await app.settings.cancel();

  // A narrow window: the single layout with its action bar, used with the keyboard and the mouse.
  await app.resizeTo(412);
  await app.single.goTo("/work/src");
  await app.single.expectFolder("src");
  await app.single.list.focus();
  // A text file selected: Unpack does not apply, so the bar does not show it.
  await app.press("Home", "ArrowDown", "Insert");
  await app.single.expectActionShown("Done", true);
  await app.single.expectActionShown("Unpack here", false);
  await app.single.clickAction("Done");
  // The zip (the last row) selected: Unpack shows, with the plugin badge, and runs.
  await app.press("End", "Insert");
  await app.single.expectActionShown("Unpack here", true);
  await app.single.expectActionPluginBadge("Unpack here");
  await app.single.clickAction("Unpack here");
  await app.plugins.runPlan("Unpack the archive");
  await expect(app.single.row("readme.txt")).toBeVisible();
});
