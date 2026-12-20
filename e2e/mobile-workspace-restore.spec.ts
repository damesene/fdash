import { expect, test } from "./fixtures/test.ts";
import { FdashApp } from "./pages/fdash-app.ts";

/**
 * On a phone too the tabs come back after a reload (owner decision 2026-12-20, brief 10.5). The
 * strip shows both panels' tabs: the other panel keeps its roots overview tab.
 */

test("tabs and the shown tab come back after a reload", async ({ page }) => {
  const app = new FdashApp(page);
  await app.openSingle();
  await app.single.goTo("/work/src");
  await app.single.expectFolder("src");
  await app.single.newTab();
  await app.single.goTo("/media/Movies");
  await app.single.expectFolder("Movies");
  await app.single.expectTabNames(["src", "Movies", "Roots"]);

  await app.history.reload();
  await app.single.expectTabNames(["src", "Movies", "Roots"]);
  await expect(app.single.activeTab).toHaveAccessibleName("Movies");
  await app.single.expectFolder("Movies");
});
