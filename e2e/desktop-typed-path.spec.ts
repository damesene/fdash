import { expect, test } from "./fixtures/test.ts";
import { DEEP_PATH, writeLongNames } from "./fixtures/work-root.ts";
import { FdashApp } from "./pages/fdash-app.ts";

/**
 * A path typed into the path row (owner decision 2026-12-21): another folder starts a new
 * breadcrumb trail, so the grey crumbs of deeper folders go, also for a folder on the trail; the
 * same folder keeps them. A path that does not exist is opened and shows the usual error.
 */

const DEEP = DEEP_PATH.split("/").slice(2);
const TRAIL = ["Roots", "work", ...DEEP];
const SECOND_LEVEL = `/work/${DEEP.slice(0, 2).join("/")}`;

async function upTheTrail(app: FdashApp): Promise<void> {
  writeLongNames();
  await app.open();
  await app.left.goTo(DEEP_PATH);
  await app.left.expectFolder("fifth-level-folder");
  await app.left.clickCrumb("second-level");
  await app.left.expectFolder("second-level");
  await app.left.expectTrail(TRAIL, "second-level");
}

test("typing a folder on the trail drops the deeper crumbs after it", async ({ page }) => {
  const app = new FdashApp(page);
  await upTheTrail(app);
  await app.left.goTo("/work");
  await app.left.expectFolder("work");
  await app.left.expectTrail(["Roots", "work"], "work");
});

test("typing the folder shown keeps the deeper crumbs", async ({ page }) => {
  const app = new FdashApp(page);
  await upTheTrail(app);
  await app.left.goTo(`${SECOND_LEVEL}/`);
  await app.left.expectFolder("second-level");
  await app.left.expectTrail(TRAIL, "second-level");
});

test("typing a path that does not exist opens it, shows the error and drops the crumbs", async ({ page }) => {
  const app = new FdashApp(page);
  await upTheTrail(app);
  await app.left.goTo("/work/gone/deeper");
  await expect(app.left.listError).toContainText("does not exist");
  await app.left.expectTrail(["Roots", "work", "gone", "deeper"], "deeper");
  await app.history.expectAddress("/?path=/work/gone/deeper");
  // Back returns to the folder before, which still lists.
  await app.history.back();
  await app.left.expectFolder("second-level");
});
