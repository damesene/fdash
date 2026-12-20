import { expect, test } from "./fixtures/test.ts";
import { FdashApp } from "./pages/fdash-app.ts";
import { PARENT_ROW } from "./pages/file-rows.ts";

/** The parent row on a phone (owner decision 2026-12-20): a tap opens the parent. */

test("a tap on the parent row opens the parent, and from a root the roots overview", async ({ page }) => {
  const app = new FdashApp(page);
  await app.openSingle();
  await app.single.goTo("/work/src");
  await app.single.expectFolder("src");
  await app.single.expectParentRowFirst();
  await app.single.tapRow(PARENT_ROW);
  await app.single.expectFolder("work");
  await app.single.tapRowIcon(PARENT_ROW);
  await app.single.expectFolder("Roots");
  await expect(app.single.parentRow).toHaveCount(0);
});

test("a long-press on the parent row selects nothing", async ({ page }) => {
  const app = new FdashApp(page);
  await app.openSingle();
  await app.single.goTo("/work/src");
  await app.single.expectFolder("src");
  await app.single.longPressRow(PARENT_ROW);
  await expect(app.single.selectedRows).toHaveCount(0);
});
