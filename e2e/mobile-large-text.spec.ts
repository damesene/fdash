import { expect, test } from "./fixtures/test.ts";
import { HUGE_LINES, hugeLine, writeHugeText } from "./fixtures/work-root.ts";
import { FdashApp } from "./pages/fdash-app.ts";
import { LargeText } from "./pages/large-text.ts";

const HUGE = "huge.txt";

test("a large text file on a phone: the bar, a line and the options by finger", async ({ page }) => {
  writeHugeText();
  const app = new FdashApp(page);
  await app.open();
  await app.single.goTo("/work/texts");
  await app.single.tapRow(HUGE);
  await app.viewers.expectOpen(HUGE, "Text viewer");
  const text = new LargeText(page, HUGE);
  await text.expectFirstLine(1);

  await text.dragBarByFinger(0.5);
  await text.expectPosition(40, 60);
  await text.expectFirstLineIn(0.4 * HUGE_LINES, 0.6 * HUGE_LINES);

  await text.button("Line numbers").tap();
  await text.expectNumbered();
  await text.button("Go to line").tap();
  const panel = text.panel("Go to line");
  await panel.field.fill(String(HUGE_LINES));
  await panel.button("Go").tap();
  await expect(panel.row).toBeHidden();
  await text.expectLastRow(hugeLine(HUGE_LINES));

  await text.button("Find").tap();
  const find = text.panel("Find");
  await expect(panel.row).toBeHidden();
  await find.field.fill("line 100000");
  await find.field.press("Enter");
  await expect(find.outcome).toHaveText("1 of 1");
  await text.expectLineSeen(100_000);
  await find.button("Close").tap();
  await expect(find.row).toBeHidden();
});
