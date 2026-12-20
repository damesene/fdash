import { rmSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "./fixtures/test.ts";
import { WORK_ROOT } from "./fixtures/work-root.ts";
import { FdashApp } from "./pages/fdash-app.ts";

/**
 * The workspace comes back after a reload (owner decision 2026-12-20, brief 10.5): both panels'
 * tabs, their folders, the active tab of each panel and the active panel, stored on the device.
 */

test("restores two tabs left and two right, the active tabs and the active panel", async ({ page }) => {
  const app = new FdashApp(page);
  await app.open();
  await app.left.goTo("/work/src");
  await app.left.expectFolder("src");
  await app.press("Alt+t");
  await app.left.goTo("/media/Movies");
  await app.left.expectFolder("Movies");
  await app.left.tab("src").click();
  await app.left.expectFolder("src");

  await app.right.goTo("/work/dst");
  await app.right.expectFolder("dst");
  await app.press("Alt+t");
  await app.right.goTo("/media/Music");
  await app.right.expectFolder("Music");
  await app.right.expectFocused();

  await app.history.reload();
  await expect(app.left.tabs).toHaveText(["src", "Movies"]);
  await expect(app.right.tabs).toHaveText(["dst", "Music"]);
  await expect(app.left.activeTab).toHaveText("src");
  await expect(app.right.activeTab).toHaveText("Music");
  await app.left.expectFolder("src");
  await app.right.expectFolder("Music");
  await app.right.expectFocused();
  await app.history.expectAddress("/?path=/media/Music");
});

test("a restored tab whose folder is gone shows the usual error", async ({ page }) => {
  const app = new FdashApp(page);
  await app.open();
  await app.left.goTo("/work/src");
  await app.left.expectFolder("src");
  await app.press("Alt+t");
  await app.left.goTo("/work/dst");
  await app.left.expectFolder("dst");
  await app.left.tab("src").click();
  await app.left.expectFolder("src");

  rmSync(join(WORK_ROOT, "dst"), { recursive: true });
  await app.history.reload();
  await expect(app.left.tabs).toHaveText(["src", "dst"]);
  await app.left.tab("dst").click();
  await expect(app.left.listError).toContainText("does not exist");
});
