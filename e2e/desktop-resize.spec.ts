import { expect, test } from "./fixtures/test.ts";
import { FdashApp } from "./pages/fdash-app.ts";

/**
 * M4 acceptance (brief 16): resizing a desktop window across the breakpoint keeps all tabs and the
 * selection. Below 860 px the single layout shows both panels' tabs in one strip; above 940 px
 * the two panels come back as they were.
 */

test("resizing across the breakpoint keeps every tab and the selection", async ({ page }) => {
  const app = new FdashApp(page);
  await app.resizeTo(1200);
  await app.open();
  await app.left.goTo("/work/src");
  await app.left.expectFolder("src");
  await app.press("Alt+t");
  await app.left.goTo("/work/dst");
  await app.left.expectFolder("dst");
  await app.right.goTo("/media/Movies");
  await app.right.expectFolder("Movies");
  await app.left.tab("src").click();
  await app.left.expectFolder("src");
  await app.left.click("a.txt", ["Control"]);
  await app.left.click("c.txt", ["Control"]);
  await app.left.expectSelected(["a.txt", "c.txt"]);
  await app.left.expectCursor("c.txt");

  // Between 860 and 940 px the layout stays as it is (hysteresis).
  await app.resizeTo(900);
  await expect(app.left.tabs).toHaveCount(2);

  await app.resizeTo(820);
  await expect(app.single.strip).toBeVisible();
  await expect(app.single.tabs).toHaveText(["src", "dst", "Movies"]);
  await expect(app.single.activeTab).toHaveAccessibleName("src");
  await app.single.expectFolder("src");
  await app.single.expectSelected(["a.txt", "c.txt"]);

  await app.resizeTo(900);
  await expect(app.single.strip).toBeVisible();

  await app.resizeTo(1000);
  await expect(app.left.tabs).toHaveText(["src", "dst"]);
  await expect(app.right.tabs).toHaveText(["Movies"]);
  await expect(app.left.activeTab).toHaveAccessibleName("src");
  await app.left.expectSelected(["a.txt", "c.txt"]);
  await app.left.expectCursor("c.txt");
  await app.right.expectFolder("Movies");
});
