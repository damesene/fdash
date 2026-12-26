import { expect, test } from "./fixtures/test.ts";
import { patchSettings } from "./fixtures/work-root.ts";
import { FdashApp } from "./pages/fdash-app.ts";

/**
 * Live state across devices (ADR-0015, ADR-0019): settings changed elsewhere arrive live, a save
 * that missed them meets a conflict and is applied on top, and a dropped connection catches up.
 * Each path is forced deterministically by routing the event WebSocket through the test.
 */

async function openMedia(app: FdashApp): Promise<void> {
  await app.open();
  await app.left.expectCursor("archive");
  await app.left.cursorTo("media");
  await app.press("Enter");
  await app.left.expectFolder("media");
  await app.left.expectCursor("Documents");
}

test("the theme setting recolours the app whatever the system's scheme is", async ({ page }) => {
  const app = new FdashApp(page);
  await page.emulateMedia({ colorScheme: "light" });
  await openMedia(app);
  await app.expectColours("light");
  await app.openSettings();
  await app.settings.chooseTheme("Dark");
  await app.settings.save();
  await app.expectTheme("dark");
  await page.emulateMedia({ colorScheme: "dark" });
  await app.openSettings();
  await app.settings.chooseTheme("Light");
  await app.settings.save();
  await app.expectTheme("light");
});

test("a change made elsewhere arrives live, so saving on top of it simply saves", async ({
  page,
  request,
}) => {
  const app = new FdashApp(page);
  await openMedia(app);
  // Another device shows hidden files; the open tab follows once the change has arrived live.
  await patchSettings(request, { showHidden: true });
  await expect(app.left.row(".hidden")).toBeVisible();
  await app.openSettings();
  await app.settings.chooseTheme("Dark");
  await app.settings.save();
  // No conflict to tell about.
  await expect(app.notice).not.toContainText("changed elsewhere");
  await app.expectTheme("dark");
  const stored: unknown = await (await request.get("/api/v1/me/settings")).json();
  expect(stored).toMatchObject({ settings: { theme: "dark", showHidden: true } });
});

test("a save that missed a change made elsewhere meets a conflict and is applied on top", async ({
  page,
  request,
}) => {
  const app = new FdashApp(page);
  const live = await app.traffic.interceptLiveEvents();
  await openMedia(app);
  await app.openSettings();
  // The page no longer hears the core, so it saves on the revision it read first.
  live.hold();
  await patchSettings(request, { dateFormat: "iso" });
  await app.settings.chooseTheme("Dark");
  await app.settings.save();
  await expect(app.notice).toHaveText("The settings were changed elsewhere; your change was applied on top.");
  await app.expectTheme("dark");
  const stored: unknown = await (await request.get("/api/v1/me/settings")).json();
  expect(stored).toMatchObject({ settings: { theme: "dark", dateFormat: "iso" } });
});

test("catches up on what changed while the live connection was down", async ({ page, request }) => {
  const app = new FdashApp(page);
  const live = await app.traffic.interceptLiveEvents();
  await openMedia(app);
  await live.drop();
  await live.expectReconnectAttempt();
  // Changed while the page cannot hear the core: it learns it after reconnecting (resync).
  await patchSettings(request, { showHidden: true });
  live.restore();
  await expect(app.left.row(".hidden")).toBeVisible({ timeout: 20_000 });
});
