import { expect, test } from "./fixtures/test.ts";
import { FdashApp } from "./pages/fdash-app.ts";

/**
 * Brief 11.7 items 1 and 2 on a phone: tabs are horizontally paged views (scroll snap) showing the
 * active tab and its neighbours only; swiping past the last tab creates a tab, before the first
 * one shows the "Bookmarks" page. Keyboard shortcuts still work in this layout.
 */

test("pages between tabs by swiping and renders only the shown tab and its neighbours", async ({ page }) => {
  const app = new FdashApp(page);
  await app.openSingle();
  const single = app.single;
  await single.goTo("/work/src");
  await single.expectFolder("src");
  await single.newTab();
  await single.goTo("/work/dst");
  await single.expectFolder("dst");
  await single.newTab();
  await single.goTo("/media/Movies");
  await single.expectFolder("Movies");
  // The first panel's tabs, then the second panel's (its roots overview).
  await single.expectTabNames(["src", "dst", "Movies", "Roots"]);
  await expect(single.activeTab).toHaveAccessibleName("Movies");
  // Movies with its neighbours dst and Roots; src is not rendered.
  await expect(single.renderedLists).toHaveCount(3);

  await single.swipeRight();
  await expect(single.activeTab).toHaveAccessibleName("dst");
  await single.expectFolder("dst");
  await single.swipeRight();
  await expect(single.activeTab).toHaveAccessibleName("src");
  // src has dst after it and the "Bookmarks" page before it.
  await expect(single.renderedLists).toHaveCount(2);
  await single.swipeLeft();
  await expect(single.activeTab).toHaveAccessibleName("dst");

  // A short movement turns no page: it is a tap, which opens the file in its viewer.
  await single.wiggle("c.txt");
  await app.viewers.expectOpen("c.txt", "Text viewer");
  await app.viewers.close("c.txt");
  await expect(single.activeTab).toHaveAccessibleName("dst");

  // Keyboard shortcuts stay active in the single layout (brief 11.3).
  await app.press("Alt+Period");
  await expect(single.activeTab).toHaveAccessibleName("Movies");
  await single.tapTab("src");
  await single.expectFolder("src");
});

test("swiping past the last tab opens a new tab in the current folder; before the first one opens the places drawer", async ({
  page,
}) => {
  const app = new FdashApp(page);
  await app.openSingle();
  const single = app.single;
  await expect(single.tabs).toHaveCount(2);
  await single.swipeLeft();
  await expect(single.tabs).toHaveCount(2);
  // The last tab shows src.
  await single.goTo("/work/src");
  await single.expectFolder("src");
  await single.swipeLeft();
  // The "New tab" page snapped into view: a tab was created there, in the current folder.
  await expect(single.tabs).toHaveCount(3);
  await single.expectTabNames(["Roots", "src", "src"]);
  await expect(single.activeTab).toHaveAccessibleName("src");
  await single.expectFolder("src");
  await expect(single.newTabPage).toBeAttached();

  await single.swipeRight();
  await single.swipeRight();
  await expect(single.tabs).toHaveCount(3);
  await single.swipeRight();
  // No page before the first tab: the places drawer ("Bookmarks") slides over it, with the roots,
  // bookmarks and saved tab sets.
  await single.places.expectOpen(true);
  await single.places.list.expectGroup("Roots", ["media", "archive", "work"]);
  await single.places.list.open("Roots", "work");
  await single.expectFolder("work");
  await expect(single.activeTab).toHaveAccessibleName("work");
  await expect(single.tabs).toHaveCount(3);
});

test("with the device setting for the home folder, a tab opened by swiping starts there", async ({
  page,
}) => {
  const app = new FdashApp(page);
  await app.openSingle();
  await app.openSettings();
  await app.settings.chooseNewTabStart("The home folder");
  await app.settings.save();
  await expect(app.settings.dialog).toBeHidden();
  const single = app.single;
  await single.swipeLeft();
  await single.goTo("/work/src");
  await single.expectFolder("src");
  await single.swipeLeft();
  await expect(single.tabs).toHaveCount(3);
  // No home folder is set: the home is the roots overview.
  await single.expectTabNames(["Roots", "src", "Roots"]);
  await single.expectFolder("Roots");
});

test("a page let go halfway glides on to the next tab instead of jumping", async ({ page }) => {
  const app = new FdashApp(page);
  await app.openSingle();
  const single = app.single;
  await single.goTo("/work/src");
  await single.newTab();
  await single.goTo("/work/dst");
  await single.swipeRight();
  await expect(single.activeTab).toHaveAccessibleName("src");

  const glide = await single.releaseHalfwayLeft();
  await expect(single.activeTab).toHaveAccessibleName("dst");
  // The released page keeps moving left over several frames and never back.
  const shown = `positions after the release: ${glide.positions.map(Math.round).join(", ")}`;
  expect(glide.between, shown).toBeGreaterThanOrEqual(3);
  expect(glide.onlyForward, shown).toBe(true);
});

test("tapping another tab moves no tab although the active title is bold", async ({ page }) => {
  const app = new FdashApp(page);
  await app.openSingle();
  const single = app.single;
  await single.goTo("/work/src");
  await single.expectFolder("src");
  await single.newTab();
  await single.goTo("/media/Movies");
  await single.expectFolder("Movies");
  await single.expectTabsStayWhenTapping("src");
});
