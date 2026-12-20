import { expect, test } from "./fixtures/test.ts";
import { FdashApp } from "./pages/fdash-app.ts";

/**
 * The panels take the free height of the window and the function-key bar stays one row, whether or
 * not the reload notice is shown (the notice once decided which row stretched).
 */

async function expectPanelsFillTheWindow(app: FdashApp): Promise<void> {
  const { viewport, panel, functionKeys } = await app.layoutHeights();
  expect(panel).toBeGreaterThan(viewport * 0.75);
  expect(functionKeys).toBeLessThan(60);
}

test("the panels fill the window without the reload notice", async ({ page }) => {
  const app = new FdashApp(page);
  await app.open();
  await expect(app.reloadButton).toHaveCount(0);
  await expectPanelsFillTheWindow(app);
});

test("the panels fill the window with the reload notice", async ({ page }) => {
  const app = new FdashApp(page);
  await app.traffic.reportNewerServerBuild();
  await app.open();
  await expect(app.reloadButton).toBeVisible();
  await expectPanelsFillTheWindow(app);
});

test("the keyboard's panel is framed, the other one is not", async ({ page }) => {
  const app = new FdashApp(page);
  await app.open();
  await app.left.list.focus();
  await app.press("Tab");
  await app.right.expectFramed(true);
  await app.left.expectFramed(false);
  await app.press("Tab");
  await app.left.expectFramed(true);
  await app.right.expectFramed(false);
});
