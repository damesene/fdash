import { expect, test } from "./fixtures/test.ts";
import { FdashApp } from "./pages/fdash-app.ts";
import { FilterBar } from "./pages/filter-bar.ts";

/**
 * Type to filter on a phone (owner decision 2026-12-21; the feature module `filter`): Filter in the
 * action bar opens the input above the bar with the soft keyboard, and its X closes it.
 */
test("Filter in the action bar opens the input, typing narrows the list, and the X closes it", async ({
  page,
}) => {
  const app = new FdashApp(page);
  await app.openSingle();
  await app.single.goTo("/work/src");
  await app.single.expectFolder("src");
  await expect(app.single.rows).toHaveCount(3);
  const filter = new FilterBar(page);

  await app.single.action("Filter");
  await expect(filter.input).toBeFocused();
  await page.keyboard.type("B");
  await expect(app.single.rows).toHaveCount(1);
  await expect(app.single.row("b.txt")).toBeVisible();
  await expect(app.single.status).toHaveText("1 of 3 items");

  // The on-screen keyboard's Enter goes to the list and opens nothing.
  await page.keyboard.press("Enter");
  await expect(filter.input).not.toBeFocused();
  await filter.expectQuery("B");
  await app.single.expectFolder("src");
  await app.viewers.expectClosed("b.txt");

  await app.single.touch.tap(filter.closeButton);
  await filter.expectClosed();
  await expect(app.single.rows).toHaveCount(3);
});
