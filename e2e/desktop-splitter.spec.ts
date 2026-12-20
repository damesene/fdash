import { expect, test } from "./fixtures/test.ts";
import { FdashApp } from "./pages/fdash-app.ts";

/**
 * The splitter between the panels of the dual layout (owner decision 2026-12-20): drag, double
 * click back to 50 : 50, arrow keys in 5 % steps, and the ratio kept per device across a reload.
 */

test("dragging the splitter changes the panel widths and shows the ratio while dragging", async ({
  page,
}) => {
  const app = new FdashApp(page);
  await app.open();
  await app.splitter.expectValue(50);
  const before = await app.splitter.widths();
  await app.splitter.dragBy(200, async () => {
    await app.splitter.expectTip(/^\d+ : \d+$/);
  });
  const after = await app.splitter.widths();
  expect(after.left).toBeGreaterThan(before.left + 150);
  expect(after.right).toBeLessThan(before.right - 150);
  await app.splitter.expectTip("");
});

test("a double click restores exactly 50 : 50", async ({ page }) => {
  const app = new FdashApp(page);
  await app.open();
  await app.splitter.dragBy(-180);
  const dragged = await app.splitter.widths();
  expect(dragged.left).toBeLessThan(dragged.right - 100);
  await app.splitter.doubleClick();
  await app.splitter.expectValue(50);
  const { left, right } = await app.splitter.widths();
  expect(Math.abs(left - right)).toBeLessThanOrEqual(1);
});

test("the arrow keys move the splitter by 5 %, Home and End to the limits, Enter to the middle", async ({
  page,
}) => {
  const app = new FdashApp(page);
  await app.open();
  await app.splitter.press("ArrowLeft");
  await app.splitter.expectValue(45);
  await app.splitter.press("ArrowRight");
  await app.splitter.press("ArrowRight");
  await app.splitter.expectValue(55);
  await app.splitter.press("Home");
  const { left } = await app.splitter.widths();
  // The smallest panel keeps its minimum width (--fd-panel-min-width, 280 px).
  expect(left).toBeGreaterThanOrEqual(279);
  expect(left).toBeLessThan(300);
  await app.splitter.press("Enter");
  await app.splitter.expectValue(50);
});

test("the ratio survives a reload", async ({ page }) => {
  const app = new FdashApp(page);
  await app.open();
  await app.splitter.press("ArrowRight");
  await app.splitter.press("ArrowRight");
  await app.splitter.expectValue(60);
  await app.reload();
  await app.splitter.expectValue(60);
  const { left, right } = await app.splitter.widths();
  expect(left / (left + right)).toBeCloseTo(0.6, 1);
});
