import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { ADDRESS_NAME, ADDRESS_NAME_ESCAPED } from "./fixtures/special-names.ts";
import { test } from "./fixtures/test.ts";
import { WORK_ROOT } from "./fixtures/work-root.ts";
import { FdashApp } from "./pages/fdash-app.ts";

/**
 * The address and the browser's Back and Forward (brief 11.12), in both layouts: the address names
 * the active tab's folder, and Back and Forward walk the folder changes.
 */

test("Back twice and Forward once walk the folders opened, and the address follows", async ({ page }) => {
  const app = new FdashApp(page);
  await app.history.open("/");
  await app.history.expectAddress("/");
  await app.showFolder("/work", "work");
  await app.history.expectAddress("/?path=/work");
  await app.any.openRow("src");
  await app.any.expectFolder("src");
  await app.showFolder("/media/Movies", "Movies");
  await app.history.expectAddress("/?path=/media/Movies");
  await app.history.back();
  await app.any.expectFolder("src");
  await app.history.expectAddress("/?path=/work/src");
  await app.history.back();
  await app.any.expectFolder("work");
  await app.history.forward();
  await app.any.expectFolder("src");
  await app.history.expectAddress("/?path=/work/src");
});

test("opens the folder of an address loaded directly, keeps it on reload and still goes back", async ({
  page,
}) => {
  const app = new FdashApp(page);
  await app.history.open("/?path=/work/src");
  await app.any.expectFolder("src");
  await app.history.expectAddress("/?path=/work/src");
  await app.showFolder("/work/dst", "dst");
  await app.history.reload();
  await app.any.expectFolder("dst");
  await app.history.expectAddress("/?path=/work/dst");
  await app.history.back();
  await app.any.expectFolder("src");
});

test("a name with spaces, %, #, ? and accents round-trips through the address", async ({ page }) => {
  mkdirSync(join(WORK_ROOT, ADDRESS_NAME));
  const address = `/?path=/work/${ADDRESS_NAME_ESCAPED}`;
  const app = new FdashApp(page);
  await app.history.open("/");
  await app.showFolder(`/work/${ADDRESS_NAME.replace("%", "%25")}`, ADDRESS_NAME);
  await app.history.expectAddress(address);
  await app.history.reload();
  await app.any.expectFolder(ADDRESS_NAME);
  // The bare page keeps the restored workspace; `?path=/` names the roots overview.
  await app.history.open("/");
  await app.any.expectFolder(ADDRESS_NAME);
  await app.history.open("/?path=/");
  await app.any.expectFolder("Roots");
  await app.history.expectAddress("/");
  await app.history.open(address);
  await app.any.expectFolder(ADDRESS_NAME);
  await app.history.expectAddress(address);
});

test("an address whose folder is gone opens it and shows that it does not exist", async ({ page }) => {
  const app = new FdashApp(page);
  await app.history.open("/?path=/work/gone");
  await app.any.expectListError("does not exist");
  await app.history.expectAddress("/?path=/work/gone");
});

test("an address naming a file shows the roots overview at /", async ({ page }) => {
  const app = new FdashApp(page);
  await app.history.open("/?path=/work/src/a.txt");
  await app.any.expectFolder("Roots");
  await app.history.expectAddress("/");
});
