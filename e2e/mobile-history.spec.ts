import { test } from "./fixtures/test.ts";
import { FdashApp } from "./pages/fdash-app.ts";

/** The phone's system back (brief 11.12): selection mode and menus first, then folders. */

async function openSrcFromWork(app: FdashApp): Promise<void> {
  await app.openSingle();
  await app.single.goTo("/work");
  await app.single.expectFolder("work");
  await app.single.tapRow("src");
  await app.single.expectFolder("src");
}

test("system back ends selection mode first, then returns to the previous folder", async ({ page }) => {
  const app = new FdashApp(page);
  await openSrcFromWork(app);
  await app.single.longPressRow("a.txt");
  await app.single.expectSelected(["a.txt"]);
  await app.goBack();
  await app.single.expectSelected([]);
  await app.single.expectFolder("src");
  await app.goBack();
  await app.single.expectFolder("work");
  await app.history.forward();
  await app.single.expectFolder("src");
});

test("system back closes an open menu before it changes folders", async ({ page }) => {
  const app = new FdashApp(page);
  await openSrcFromWork(app);
  await app.single.longPressTab("src");
  await app.menus.expectOpen("Tab src");
  await app.goBack();
  await app.menus.expectClosed("Tab src");
  await app.single.expectFolder("src");
  await app.goBack();
  await app.single.expectFolder("work");
});

test("switching tabs adds no entry", async ({ page }) => {
  const app = new FdashApp(page);
  await app.openSingle();
  await app.single.goTo("/work/src");
  await app.single.expectFolder("src");
  // The new tab starts in a copy of the folder; opening another folder there is one entry.
  await app.single.newTab();
  await app.single.goTo("/media");
  await app.single.expectFolder("media");
  await app.history.expectAddress("/?path=/media");
  await app.single.tapTab("src");
  await app.history.expectAddress("/?path=/work/src");
  await app.goBack();
  await app.single.expectFolder("src");
  await app.goBack();
  await app.single.expectFolder("Roots");
  await app.goBack();
  await app.expectLeftApp();
});
