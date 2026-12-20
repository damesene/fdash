import { expect, test } from "./fixtures/test.ts";
import { FdashApp } from "./pages/fdash-app.ts";

test("the on-screen keyboard never covers the dialog being typed in", async ({ page }) => {
  const app = new FdashApp(page);
  await app.openSingle();
  await app.single.goTo("/work/src");
  await app.single.expectFolder("src");
  await app.single.action("New folder");
  await app.fileDialog.expectOpen("New folder");
  await app.fileDialog.nameField("New folder").focus();
  await app.showKeyboard();
  await app.fileDialog.expectFieldAndButtonsInView("New folder");
  await app.fileDialog.fillName("New folder", "typed above the keyboard");
  await expect(app.fileDialog.nameField("New folder")).toHaveValue("typed above the keyboard");
});
