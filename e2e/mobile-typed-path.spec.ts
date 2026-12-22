import { expect, test } from "./fixtures/test.ts";
import { DEEP_PATH, writeLongNames } from "./fixtures/work-root.ts";
import { FdashApp } from "./pages/fdash-app.ts";

/**
 * A path typed into the path row on a phone (owner decision 2026-12-21): another folder starts a
 * new breadcrumb trail, the same folder keeps it, and a path that does not exist is opened and
 * shows the usual error.
 */

const DEEP = DEEP_PATH.split("/").slice(2);
const TRAIL = ["Roots", "work", ...DEEP];

async function upTheTrail(app: FdashApp): Promise<void> {
  writeLongNames();
  await app.openSingle();
  await app.single.goTo(DEEP_PATH);
  await app.single.expectFolder("fifth-level-folder");
  await app.single.swipePathUntilShown("second-level");
  await app.single.tapCrumb("second-level");
  await app.single.expectFolder("second-level");
  await app.single.expectTrail(TRAIL, "second-level");
}

test("typing a folder on the trail drops the deeper crumbs, the same folder keeps them", async ({ page }) => {
  const app = new FdashApp(page);
  await upTheTrail(app);
  await app.single.goTo(`/work/${DEEP.slice(0, 2).join("/")}`);
  await app.single.expectFolder("second-level");
  await app.single.expectTrail(TRAIL, "second-level");
  await app.single.goTo("/work");
  await app.single.expectFolder("work");
  await app.single.expectTrail(["Roots", "work"], "work");
});

test("typing a path that does not exist opens it and shows the error", async ({ page }) => {
  const app = new FdashApp(page);
  await upTheTrail(app);
  await app.single.goTo("/work/gone");
  await expect(app.single.listError).toContainText("does not exist");
  await app.single.expectTrail(["Roots", "work", "gone"], "gone");
  await app.history.expectAddress("/?path=/work/gone");
});
