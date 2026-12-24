import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "./fixtures/test.ts";
import { WORK_ROOT } from "./fixtures/work-root.ts";
import { FdashApp } from "./pages/fdash-app.ts";

/**
 * Moving tabs on a desktop (owner decision 2026-12-22): a tab dragged along its strip is reordered,
 * dropped anywhere on the other panel's strip area it moves there, with Ctrl it is copied; a
 * marker shows where it goes, the cursor shows a move or a copy, Escape cancels. A panel's last tab
 * closes and moves out too, leaving a new tab on the home folder (the roots without one). Keys and the tab menu move the active tab too. A strip with more tabs
 * than fit keeps the active tab in view, fades the end that hides tabs and lists all in "All tabs".
 */

/** The left panel with three tabs: Movies, Music and Documents (active). */
async function threeTabs(app: FdashApp): Promise<void> {
  await app.open();
  await app.left.goTo("/media/Movies");
  await app.left.expectFolder("Movies");
  for (const folder of ["Music", "Documents"]) {
    await app.press("Alt+t");
    await app.left.goTo(`/media/${folder}`);
    await app.left.expectFolder(folder);
  }
  await app.tabMoves.expectNames(app.left.tabs, ["Movies", "Music", "Documents"]);
}

test("drags a tab along its strip: a marker shows where it goes, the drop reorders it", async ({ page }) => {
  const app = new FdashApp(page);
  await threeTabs(app);
  await app.tabMoves.drag(app.left.tab("Movies"), app.left.tab("Documents"), {
    side: "end",
    whileOver: async () => {
      await expect(app.tabMoves.marker).toHaveCount(1);
      await expect(app.tabMoves.marker).toHaveAttribute("data-side", "after");
    },
  });
  await app.tabMoves.expectNames(app.left.tabs, ["Music", "Documents", "Movies"]);
  await expect(app.tabMoves.marker).toHaveCount(0);
  await expect(app.left.activeTab).toHaveAccessibleName("Movies");
  await app.messages.expectInfo("Tab moved to position 3 of 3 in the left panel");
});

test("Escape cancels a tab drag", async ({ page }) => {
  const app = new FdashApp(page);
  await threeTabs(app);
  await app.tabMoves.drag(app.left.tab("Movies"), app.left.tab("Documents"), { side: "end", cancel: true });
  await app.tabMoves.expectNames(app.left.tabs, ["Movies", "Music", "Documents"]);
  await expect(app.tabMoves.marker).toHaveCount(0);
});

test("drops a tab on the other panel's strip: it moves there with its folder and is shown", async ({
  page,
}) => {
  const app = new FdashApp(page);
  await threeTabs(app);
  await app.tabMoves.drag(app.left.tab("Music"), app.right.tab("Roots"), { side: "start" });
  await app.tabMoves.expectNames(app.left.tabs, ["Movies", "Documents"]);
  await app.tabMoves.expectNames(app.right.tabs, ["Music", "Roots"]);
  await expect(app.right.activeTab).toHaveAccessibleName("Music");
  await app.right.expectFolder("Music");
  await app.messages.expectInfo("Tab moved to position 1 of 2 in the right panel");
});

test("with Ctrl held the dropped tab is copied, the original stays", async ({ page }) => {
  const app = new FdashApp(page);
  await threeTabs(app);
  await app.tabMoves.drag(app.left.tab("Music"), app.right.tab("Roots"), { side: "end", copy: true });
  await app.tabMoves.expectNames(app.left.tabs, ["Movies", "Music", "Documents"]);
  await app.tabMoves.expectNames(app.right.tabs, ["Roots", "Music"]);
  await app.right.expectFolder("Music");
  await app.messages.expectInfo("Tab copied to position 2 of 2 in the right panel");
});

test("a tab dropped anywhere in the other panel's header goes to its end; the cursor shows move or copy", async ({
  page,
}) => {
  const app = new FdashApp(page);
  await threeTabs(app);
  const moves = app.tabMoves;
  const empty = await moves.pastStrip(app.right.tabStrip, await moves.rightEdge(app.right.region));
  await moves.drag(app.left.tab("Music"), empty, {
    whileOver: async () => {
      await expect(moves.marker).toHaveCount(1);
      await expect(moves.marker).toHaveAttribute("data-side", "after");
      // The closed hand on the whole page, the copy cursor while Ctrl is held.
      await moves.expectCursor("grabbing");
      await moves.holdCopyKey(true);
      await moves.expectCursor("copy");
      await moves.holdCopyKey(false);
      await moves.expectCursor("grabbing");
    },
  });
  await moves.expectNames(app.left.tabs, ["Movies", "Documents"]);
  await moves.expectNames(app.right.tabs, ["Roots", "Music"]);
  await app.right.expectFolder("Music");
  await expect(moves.marker).toHaveCount(0);
  await moves.expectDragCursorGone();
});

test("Escape ends a tab drag's cursor", async ({ page }) => {
  const app = new FdashApp(page);
  await threeTabs(app);
  await app.tabMoves.drag(app.left.tab("Movies"), app.left.tab("Documents"), {
    whileOver: () => app.tabMoves.expectCursor("grabbing"),
    cancel: true,
  });
  await app.tabMoves.expectDragCursorGone();
});

test("a panel's last tab closes and moves out too: a new tab opens on the roots, or on home once set", async ({
  page,
}) => {
  const app = new FdashApp(page);
  const moves = app.tabMoves;
  await app.open();
  // Without a home folder: the roots overview.
  await app.left.goTo("/media/Movies");
  await app.left.expectFolder("Movies");
  await moves.drag(
    app.left.tab("Movies"),
    await moves.pastStrip(app.right.tabStrip, await moves.rightEdge(app.right.region)),
  );
  await moves.expectNames(app.right.tabs, ["Roots", "Movies"]);
  await moves.expectNames(app.left.tabs, ["Roots"]);
  await app.left.goTo("/media/Music");
  await app.left.expectFolder("Music");
  await app.left.tabLooks.close("Music");
  await moves.expectNames(app.left.tabs, ["Roots"]);
  await app.left.expectFolder("Roots");
  // With a home folder: home.
  await app.left.goTo("/work/src");
  await app.left.expectFolder("src");
  await app.left.openTabMenu("src");
  await app.menus.choose("Tab src", "Set as home");
  await app.left.goTo("/media/Music");
  await app.left.expectFolder("Music");
  await app.left.tabLooks.close("Music");
  await moves.expectNames(app.left.tabs, ["src"]);
  await app.left.expectFolder("src");
  await app.left.goTo("/media/Documents");
  await app.left.expectFolder("Documents");
  await moves.drag(
    app.left.tab("Documents"),
    await moves.pastStrip(app.right.tabStrip, await moves.rightEdge(app.right.region)),
  );
  await moves.expectNames(app.right.tabs, ["Roots", "Movies", "Documents"]);
  await moves.expectNames(app.left.tabs, ["src"]);
  await app.left.expectFolder("src");
});

test("moves the active tab with Alt+Shift+comma, Alt+Shift+period and Alt+Shift+M", async ({ page }) => {
  const app = new FdashApp(page);
  await threeTabs(app);
  await app.press("Alt+Shift+Comma");
  await app.tabMoves.expectNames(app.left.tabs, ["Movies", "Documents", "Music"]);
  await app.press("Alt+Shift+Comma", "Alt+Shift+Comma");
  await app.tabMoves.expectNames(app.left.tabs, ["Documents", "Movies", "Music"]);
  await app.press("Alt+Shift+Period");
  await app.tabMoves.expectNames(app.left.tabs, ["Movies", "Documents", "Music"]);
  await app.press("Alt+Shift+M");
  await app.tabMoves.expectNames(app.left.tabs, ["Movies", "Music"]);
  await app.tabMoves.expectNames(app.right.tabs, ["Roots", "Documents"]);
  await expect(app.right.activeTab).toHaveAccessibleName("Documents");
  await app.right.expectFolder("Documents");
});

test("the tab menu moves a tab and shows the keys", async ({ page }) => {
  const app = new FdashApp(page);
  await threeTabs(app);
  await app.left.openTabMenu("Movies");
  await app.menus.expectShortcut("Tab Movies", "Move tab right", "Alt+Shift+Period");
  await app.menus.choose("Tab Movies", "Move tab right");
  await app.tabMoves.expectNames(app.left.tabs, ["Music", "Movies", "Documents"]);
});

test("a tab keeps its width when a second tab opens and its close button appears", async ({ page }) => {
  const app = new FdashApp(page);
  await app.open();
  await app.left.goTo("/media/Documents");
  await app.left.expectFolder("Documents");
  await app.tabMoves.expectTabKeepsWidth(
    app.left.tab("Documents"),
    app.tabMoves.newTabButton(app.left.tabStrip),
    async () => {
      await app.press("Alt+t");
      await app.left.goTo("/media/Music");
      await app.left.expectFolder("Music");
      await app.left.tab("Documents").hover();
    },
    app.left.tab("Music"),
  );
});

test("a strip with more tabs than fit: active tab in view, fades, All tabs, scrolling while dragging", async ({
  page,
}) => {
  const names = Array.from({ length: 14 }, (_, index) => `t${String(index + 1).padStart(2, "0")}`);
  for (const name of names) mkdirSync(join(WORK_ROOT, name));
  const app = new FdashApp(page);
  await app.open();
  await app.left.goTo("/work/t01");
  await app.left.expectFolder("t01");
  const moves = app.tabMoves;
  for (const name of names.slice(1)) {
    await app.press("Alt+t");
    await app.left.goTo(`/work/${name}`);
    await app.left.expectFolder(name);
    // New tab shows after every tab opened, also after the first one too many, which brings the
    // All tabs button and so a narrower strip (owner decision 2026-12-24).
    await moves.expectInView(moves.newTabButton(app.left.tabStrip), app.left.tabStrip);
  }
  // The last tab opened is active and shown; the start hides tabs.
  await moves.expectInView(app.left.tab("t14"), app.left.tabStrip);
  await moves.expectHiddenEnd(app.left.tabStrip, "start");
  await app.press("Alt+1");
  await moves.expectInView(app.left.tab("t01"), app.left.tabStrip);
  await moves.expectHiddenEnd(app.left.tabStrip, "end");
  // All tabs lists every tab; choosing a hidden one shows it.
  await moves.allTabsButton("All left panel tabs").click();
  await moves.chooseInAllTabs("t12", "All left panel tabs");
  await expect(app.left.activeTab).toHaveAccessibleName("t12");
  await moves.expectInView(app.left.tab("t12"), app.left.tabStrip);
  // A tab dragged to the strip's end scrolls it and is dropped past the tabs shown at first.
  await app.press("Alt+1");
  await moves.expectInView(app.left.tab("t01"), app.left.tabStrip);
  await moves.dragToStripEnd(app.left.tab("t01"), app.left.tabStrip, "end", 3000);
  await moves.expectNames(app.left.tabs, [...names.slice(1), "t01"]);
});
