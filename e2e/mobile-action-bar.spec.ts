import { expect, test } from "./fixtures/test.ts";
import { writeZip } from "./fixtures/zip-file.ts";
import { FdashApp } from "./pages/fdash-app.ts";

/**
 * The phone's action bar is one user-ordered list per mode (owner decision 2026-12-20): the first
 * items that fit are icons, the rest are in More; Settings > "Action bar" reorders the lists, which
 * are stored per user on the server, and resets them.
 */

async function openActionBarPage(app: FdashApp): Promise<void> {
  await app.openSettings();
  await app.settings.openActionBar();
  await expect(app.actionBarSettings.dialog).toBeVisible();
}

test("moving Refresh to the end puts it into More, survives a reload, and Reset brings it back", async ({
  page,
}) => {
  const app = new FdashApp(page);
  await app.openSingle();
  await app.single.goTo("/work/src");
  await app.single.expectFolder("src");
  await app.single.expectActionShown("Refresh", true);

  await openActionBarPage(app);
  // This screen shows eight icons and More: the marker follows the eighth item that shows.
  await app.actionBarSettings.expectMarkerAfter("While browsing", "Rename");
  await app.actionBarSettings.moveToEnd("While browsing", "Refresh");
  await app.actionBarSettings.expectMarkerAfter("While browsing", "Delete");
  await app.actionBarSettings.save();
  await app.settings.cancel();

  await app.single.expectActionShown("Refresh", false);
  await app.single.action("More actions");
  await app.menus.expectOpen("More actions");
  // The user's list ends with Refresh; the plugins' commands that apply to the cursor's text file
  // follow (Zip archives' Pack but not its Unpack, Checksum, the e2e test plugin).
  await app.menus.expectLastItems("More actions", [
    "Refresh",
    "Pack into zip…",
    "SHA-256 checksums",
    "Greet",
    "Name a folder…",
    "Open the board",
    "Propose a folder",
    "Propose a folder tree",
    "Propose two folders",
    "Slow task",
  ]);
  // Every item of More shows its icon before its label.
  await app.menus.expectIcons("More actions");
  await app.menus.choose("More actions", "Refresh");

  await app.reload();
  await app.single.expectActionShown("Refresh", false);
  await app.single.expectActionShown("Delete", true);

  await openActionBarPage(app);
  expect((await app.actionBarSettings.items("While browsing")).at(-1)).toBe("Refresh");
  await app.actionBarSettings.reset();
  // The default order (owner decisions 2026-12-20 and 2026-12-21): Paste, New folder, Select all,
  // Sort, Filter, Refresh first, Show hidden files last.
  const reset = await app.actionBarSettings.items("While browsing");
  expect(reset[5]).toBe("Refresh");
  expect(reset.at(-1)).toBe("Show hidden files");
  await app.actionBarSettings.save();
  await app.settings.cancel();
  await app.single.expectActionShown("Refresh", true);
});

test("a finger drags an item by its handle to another place", async ({ page }) => {
  const app = new FdashApp(page);
  await app.openSingle();
  await openActionBarPage(app);
  const before = await app.actionBarSettings.items("In selection mode");
  expect(before.slice(0, 2)).toEqual(["Delete", "Copy to clipboard"]);
  await app.actionBarSettings.dragWithFinger(
    app.single.touch,
    "In selection mode",
    "Delete",
    "Cut to clipboard",
  );
  await expect
    .poll(() => app.actionBarSettings.items("In selection mode"))
    .toEqual(["Copy to clipboard", "Cut to clipboard", "Delete", ...before.slice(3)]);
  await app.actionBarSettings.save();
  await app.settings.cancel();

  // In selection mode the bar follows the new order.
  await app.single.goTo("/work/src");
  await app.single.expectFolder("src");
  await app.single.longPressRow("a.txt");
  await app.single.expectActions([
    "Done",
    /^1, .* selected: selection options$/,
    "Copy to clipboard",
    "Cut to clipboard",
    "Delete",
    "Rename",
    "Properties",
    "More actions",
  ]);
});

test("a plugin command put on the bar shows on a zip only, with the plugin badge, and runs (owner 2026-12-21)", async ({
  page,
}) => {
  writeZip("src", "docs.zip", { "readme.txt": "R" });
  const app = new FdashApp(page);
  await app.openSingle();
  await app.single.goTo("/work/src");
  await app.single.expectFolder("src");
  await openActionBarPage(app);
  await app.actionBarSettings.addPluginCommand("In selection mode", "Unpack here");
  await app.actionBarSettings.expectPluginBadge("In selection mode", "Unpack here");
  await app.actionBarSettings.moveToTop("In selection mode", "Unpack here");
  await app.actionBarSettings.save();
  await app.settings.cancel();

  await app.single.longPressRow("a.txt");
  await app.single.expectActionShown("Done", true);
  await app.single.expectActionShown("Unpack here", false);
  await app.single.done();
  await app.single.longPressRow("docs.zip");
  await app.single.expectActionShown("Unpack here", true);
  await app.single.expectActionPluginBadge("Unpack here");
  await app.single.action("Unpack here");
  await app.plugins.runPlan("Unpack the archive");
  await expect(app.single.row("readme.txt")).toBeVisible();
});
