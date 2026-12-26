import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { PULL_TO_REFRESH_PX } from "../packages/web-core/src/gestures/gesture-constants.ts";
import { expect, test } from "./fixtures/test.ts";
import { WORK_ROOT, writeManyFiles } from "./fixtures/work-root.ts";
import { FdashApp } from "./pages/fdash-app.ts";
import { PullToRefresh } from "./pages/pull-to-refresh-spinner.ts";

/**
 * Pull to refresh on a phone (the feature module `pull-to-refresh`, brief 11.7 item 10): pulling
 * the shown list down at its top reads it again, with the threshold tried 8 px short and past it.
 */

test.beforeEach(() => {
  writeManyFiles("many", 80);
});

async function openTwoTabs(app: FdashApp): Promise<void> {
  await app.openSingle();
  await app.single.goTo("/work/many");
  await app.single.expectFolder("many");
  await app.single.newTab();
  await app.single.goTo("/work/src");
  await app.single.expectFolder("src");
  await app.single.tapTab("many");
  await app.single.expectFolder("many");
}

test("pulling down at the top of the list refreshes it and says so; so does Refresh", async ({ page }) => {
  const app = new FdashApp(page);
  const pull = new PullToRefresh(page, app.single);
  await app.openSingle();
  await app.single.goTo("/work/src");
  await app.single.expectFolder("src");
  await expect(app.single.rows).toHaveCount(3);
  await app.messages.expectNone();
  writeFileSync(join(WORK_ROOT, "src", "new.txt"), "new");
  await pull.pull();
  await expect(app.single.row("new.txt")).toBeVisible();
  await app.messages.expectInfo("Reloaded /work/src");
  // The info goes after 5 s; the action bar's Refresh posts it again.
  await app.messages.expectInfoGoes();
  await app.single.action("Refresh");
  await app.messages.expectInfo("Reloaded /work/src");
});

test("pulling to refresh works after switching away from a scrolled tab (W-2)", async ({ page }) => {
  const app = new FdashApp(page);
  const pull = new PullToRefresh(page, app.single);
  await openTwoTabs(app);
  await app.single.scrollListDown();
  await expect.poll(() => app.single.listScrollTop()).toBeGreaterThan(100);
  await app.single.tapTab("src");
  await app.single.expectFolder("src");
  expect(await app.single.listScrollTop()).toBe(0);
  writeFileSync(join(WORK_ROOT, "src", "new.txt"), "new");
  await pull.pull();
  await expect(app.single.row("new.txt")).toBeVisible();
});

test("a pull 8 px short of the threshold does not arm or refresh; a full pull arms, spins and refreshes", async ({
  page,
}) => {
  const app = new FdashApp(page);
  const pull = new PullToRefresh(page, app.single);
  await app.openSingle();
  await app.single.goTo("/work/src");
  await app.single.expectFolder("src");
  await expect(app.single.rows).toHaveCount(3);
  await pull.expectPhase("idle");
  writeFileSync(join(WORK_ROOT, "src", "new.txt"), "new");
  const listings = await app.traffic.countRequests("/fs/list/parts");

  // Below the threshold the spinner follows the finger, muted; letting go slides it back.
  const short = await pull.pullAndHold(PULL_TO_REFRESH_PX - 8);
  await pull.expectPhase("pulling");
  await short.release();
  await pull.expectPhase("idle");
  await app.single.expectSettled();
  expect(listings.count()).toBe(0);
  await expect(app.single.rows).toHaveCount(3);

  // Past the threshold it locks (armed); released, it spins until the listing arrives.
  const held = await app.traffic.holdRequests("/fs/list/parts");
  const full = await pull.pullAndHold(PULL_TO_REFRESH_PX + 8);
  await pull.expectPhase("armed");
  await full.release();
  await held.expectHeld();
  await pull.expectPhase("refreshing");
  await held.release();
  await expect(app.single.row("new.txt")).toBeVisible();
  await pull.expectSpinEnds();
});
