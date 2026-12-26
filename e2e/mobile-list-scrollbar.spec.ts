import { expect, test } from "./fixtures/test.ts";
import { writeManyFiles } from "./fixtures/work-root.ts";
import { FdashApp } from "./pages/fdash-app.ts";
import { ListScrollbar } from "./pages/list-scrollbar.ts";

/** The scrollbar when the rows get another height (`list-scrollbar.spec.ts` has the rest). */

const ROWS = 3001;

test("other touch sizes keep the row at the top and the thumb where it belongs", async ({ page }) => {
  writeManyFiles("many", ROWS - 1);
  const app = new FdashApp(page);
  await app.openSingle();
  await app.single.goTo("/work/many");
  await app.single.expectFolder("many");
  const scrollbar = new ListScrollbar(app.single.list);
  await scrollbar.dragTo(0.5);
  await scrollbar.expectReal(ROWS);
  const row = await scrollbar.topRow();
  expect(row).toBeGreaterThan(1000);
  for (const density of ["Comfortable", "Compact"] as const) {
    await app.openSettings();
    await app.settings.chooseDensity(density);
    await app.settings.save();
    await scrollbar.expectReal(ROWS);
    expect(await scrollbar.topRow()).toBe(row);
  }
});
