import { expect, test } from "@playwright/test";
import { clearJobs, clearUserData, resetWorkRoot } from "./fixtures/work-root.ts";
import { FdashApp } from "./pages/fdash-app.ts";

/**
 * Brief 11.7 items 1 and 2 on a phone: tabs are horizontally paged views (scroll snap) showing the
 * active tab and its neighbours only; swiping past the last tab creates a tab, before the first
 * one shows the "Bookmarks" page. Keyboard shortcuts still work in this layout.
 */

test.beforeEach(async ({ request }) => {
  await clearJobs(request);
  await clearUserData(request);
  resetWorkRoot();
});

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

test("swiping past the last tab opens a new tab; before the first one shows the Bookmarks page", async ({
  page,
}) => {
  const app = new FdashApp(page);
  await app.openSingle();
  const single = app.single;
  await expect(single.tabs).toHaveCount(2);
  await single.swipeLeft();
  await expect(single.tabs).toHaveCount(2);
  await single.swipeLeft();
  // The "New tab" page snapped into view: a tab was created there, in the current folder.
  await expect(single.tabs).toHaveCount(3);
  await expect(single.activeTab).toHaveAccessibleName("Roots");
  await single.expectFolder("Roots");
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
