import { expect, test } from "./fixtures/test.ts";
import { FdashApp } from "./pages/fdash-app.ts";

/** Back and Forward across both panels of the dual layout (brief 11.12). */

test("switching panels adds no entry; Back returns each panel to its folder and activates it", async ({
  page,
}) => {
  const app = new FdashApp(page);
  await app.history.open("/");
  await app.left.goTo("/work/src");
  await app.left.expectFolder("src");
  await app.right.goTo("/media");
  await app.right.expectFolder("media");
  await app.history.expectAddress("/files/media");
  // A click in the left panel makes it active: the address follows, no entry is added.
  await app.left.click("a.txt");
  await app.history.expectAddress("/files/work/src");
  await app.history.back();
  await app.right.expectFolder("Roots");
  await app.left.expectFolder("src");
  await app.history.expectAddress("/files/");
  await app.history.back();
  await app.left.expectFolder("Roots");
  await app.history.forward();
  await app.left.expectFolder("src");
  await app.history.expectAddress("/files/work/src");
});

test("Alt+Left is a folder change the browser's Back undoes", async ({ page }) => {
  const app = new FdashApp(page);
  await app.history.open("/");
  await app.showFolder("/work", "work");
  await app.left.openWithDoubleClick("src");
  await app.left.expectFolder("src");
  await app.press("Alt+ArrowLeft");
  await app.left.expectFolder("work");
  await app.history.expectAddress("/files/work");
  await app.history.back();
  await app.left.expectFolder("src");
  // The tab's own history stays in step: Alt+Left goes to work again, Alt+Right back to src.
  await app.press("Alt+ArrowLeft");
  await app.left.expectFolder("work");
  await app.press("Alt+ArrowRight");
  await app.left.expectFolder("src");
});

test("Back closes an open dialog before it changes folders", async ({ page }) => {
  const app = new FdashApp(page);
  await app.history.open("/");
  await app.showFolder("/work/src", "src");
  await app.openSettings();
  await expect(app.settings.dialog).toBeVisible();
  await app.history.back();
  await expect(app.settings.dialog).toBeHidden();
  await app.left.expectFolder("src");
  await app.history.back();
  await app.left.expectFolder("Roots");
});
