import { expect, test } from "./fixtures/test.ts";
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

  await app.actionBarSettings.dragWithMouse("While browsing", "Sort", "Show hidden files");
  await expect
    .poll(() => app.actionBarSettings.items("While browsing"))
    .toEqual(["Sort", ...before.slice(0, 3), ...before.slice(4)]);
  await app.actionBarSettings.save();
  await app.settings.cancel();

  await app.resizeTo(412);
  await app.single.expectFirstAction("Sort");
});
