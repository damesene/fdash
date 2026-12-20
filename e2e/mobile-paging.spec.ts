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
  await single.goTo("work:/src");
  await single.expectFolder("src");
  await single.newTab();
  await single.goTo("work:/dst");
  await single.expectFolder("dst");
  await single.newTab();
  await single.goTo("media:/Movies");
  await single.expectFolder("Movies");
  // The first panel's tabs, then the second panel's (its roots overview).
  await expect(single.tabs).toHaveText(["src", "dst", "Movies", "Roots"]);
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

  // A short movement turns no page.
  await single.wiggle("c.txt");
  await expect(single.activeTab).toHaveAccessibleName("dst");

  // Keyboard shortcuts stay active in the single layout (brief 11.3).
  await app.press("Alt+Period");
  await expect(single.activeTab).toHaveAccessibleName("Movies");
  await single.tapTab("src");
  await single.expectFolder("src");
});

test("swiping past the last tab opens a new tab in the current folder; before the first one shows the Bookmarks page", async ({
  page,
}) => {
  const app = new FdashApp(page);
  await app.openSingle();
  const single = app.single;
  await expect(single.tabs).toHaveCount(2);
  await single.swipeLeft();
  await expect(single.tabs).toHaveCount(2);
  // The last tab shows src.
  await single.goTo("work:/src");
  await single.expectFolder("src");
  await single.swipeLeft();
  // The "New tab" page snapped into view: a tab was created there, in the current folder.
  await expect(single.tabs).toHaveCount(3);
  await expect(single.tabs).toHaveText(["Roots", "src", "src"]);
  await expect(single.activeTab).toHaveAccessibleName("src");
  await single.expectFolder("src");
  await expect(single.newTabPage).toBeAttached();

  await single.swipeRight();
  await single.swipeRight();
  await expect(single.tabs).toHaveCount(3);
  await single.swipeRight();
  // The phantom "Bookmarks" page: roots, bookmarks and saved tab sets.
  await single.bookmarksPage.expectGroup("Roots", ["media", "archive", "work"]);
  await expect(single.activeTab).toHaveCount(0);
  await single.bookmarksPage.open("Roots", "work");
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
  await single.goTo("work:/src");
  await single.expectFolder("src");
  await single.swipeLeft();
  await expect(single.tabs).toHaveCount(3);
  // No home folder is set: the home is the roots overview.
  await expect(single.tabs).toHaveText(["Roots", "src", "Roots"]);
  await single.expectFolder("Roots");
});

test("a page let go halfway glides on to the next tab instead of jumping", async ({ page }) => {
  const app = new FdashApp(page);
  await app.openSingle();
  const single = app.single;
  await single.goTo("work:/src");
  await single.newTab();
  await single.goTo("work:/dst");
  await single.swipeRight();
  await expect(single.activeTab).toHaveAccessibleName("src");

  const frames = await single.releaseHalfwayLeft();
  await expect(single.activeTab).toHaveAccessibleName("dst");
  // The released page keeps moving left over several frames, never back, and ends off screen.
  const first = frames[0] ?? 0;
  const last = frames[frames.length - 1] ?? 0;
  const between = new Set(frames.filter((x) => x < first - 1 && x > last + 1).map(Math.round));
  expect(
    between.size,
    `positions after the release: ${frames.map(Math.round).join(", ")}`,
  ).toBeGreaterThanOrEqual(3);
  expect(frames.every((x, i) => i === 0 || x <= (frames[i - 1] ?? x) + 0.5)).toBe(true);
});
