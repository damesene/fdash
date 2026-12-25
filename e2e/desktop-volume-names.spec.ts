import { expect, test } from "./fixtures/test.ts";
import { FdashApp } from "./pages/fdash-app.ts";
import { FilterBar } from "./pages/filter-bar.ts";

/**
 * The volume name of a drive describes its root (owner decision 2026-12-25, ADR-0044): lists of roots show it
 * after the name, tabs, path rows and the window title show the name alone.
 */

test("a volume name shows in lists of roots only, and the filter finds it", async ({ page }) => {
  const app = new FdashApp(page);
  await app.traffic.nameVolumes({ media: "Family data", work: "Projects" });
  await app.open();
  // Sorted by the name, not by what describes it.
  await expect(app.left.rows).toHaveCount(3);
  expect(await app.left.rowNames()).toEqual(["archive", "media, Family data", "work, Projects"]);
  await app.left.expectSecondaryText("media, Family data", "Family data");

  await app.left.list.focus();
  const filter = new FilterBar(page, app.left.region);
  await filter.typeInList("data");
  await expect(app.left.rows).toHaveCount(1);
  await app.left.openWithDoubleClick("media, Family data");

  await app.left.expectFolder("media");
  await expect(app.left.activeTab).toHaveAccessibleName("media");
  await app.left.expectTrail(["Roots", "media"], "media");
  await expect(page).toHaveTitle(/^media\b(?!.*Family)/);

  const places = await app.openPlaces();
  await places.open("Roots", "work, Projects");
  await app.left.expectFolder("work");
});

test("the folder picker shows the volume names of the roots", async ({ page }) => {
  const app = new FdashApp(page);
  await app.traffic.nameVolumes({ work: "Projects" });
  await app.open();
  await app.left.goTo("/work/src");
  await app.left.click("a.txt");
  await app.press("F5");
  await app.picker.open("Copy to folder", "Roots", "work, Projects");
  await app.picker.expectFolder("Copy to folder", "/work");
});
