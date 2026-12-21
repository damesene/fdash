import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "./fixtures/test.ts";
import { WORK_ROOT } from "./fixtures/work-root.ts";
import { FdashApp } from "./pages/fdash-app.ts";

/**
 * A command names what it does now (ADR-0025, command variants): in a narrow window with the
 * mouse, the action bar has room for every command, so the hidden-files toggle is an icon button
 * named "Show hidden files" while they are hidden and "Hide hidden files" while they are shown.
 */
test("the action bar names the hidden-files toggle by what it does now", async ({ page }) => {
  writeFileSync(join(WORK_ROOT, "src", ".secret"), "S");
  const app = new FdashApp(page);
  await app.resizeTo(820);
  await app.openSingle();
  await app.single.goTo("/work/src");
  await app.single.expectFolder("src");
  await expect(app.single.row(".secret")).toHaveCount(0);

  await app.single.expectActionShown("Show hidden files", true);
  await app.single.expectActionShown("Hide hidden files", false);
  await app.single.clickAction("Show hidden files");
  await expect(app.single.row(".secret")).toBeVisible();

  await app.single.expectActionShown("Hide hidden files", true);
  await app.single.expectActionShown("Show hidden files", false);
  await app.single.clickAction("Hide hidden files");
  await expect(app.single.row(".secret")).toHaveCount(0);
});
