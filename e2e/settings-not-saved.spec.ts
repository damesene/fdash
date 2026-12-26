import type { ListPluginSettingsResponseDto } from "@fdash-app/contracts";
import { expect, test } from "./fixtures/test.ts";
import { storedSettings } from "./fixtures/work-root.ts";
import { CoreTraffic } from "./pages/core-traffic.ts";
import { FdashApp } from "./pages/fdash-app.ts";
import { PluginsPage } from "./pages/plugins-page.ts";
import { UnsavedSettings } from "./pages/unsaved-settings.ts";

/**
 * A change that could not be saved: the strip of the settings names it on every other page and leads to it, nothing
 * typed is lost, and "Saved" comes back only once it is stored. On a desktop and on a phone.
 */
const DEMO = "E2E demo";
const GREETING = "Good morning, everybody";

/** Opens the settings in the layout of the profile. */
async function openSettings(app: FdashApp, isMobile: boolean): Promise<void> {
  if (isMobile) await app.openSingle();
  else await app.open();
  await app.openSettings();
}

test("a text that is not saved is named, found again with what was typed, and saved", async ({
  page,
  request,
  isMobile,
}) => {
  const app = new FdashApp(page);
  const plugins = new PluginsPage(page);
  const unsaved = new UnsavedSettings(app.settings);
  await openSettings(app, isMobile);
  await app.settings.openPlugins();
  await plugins.openSettings(DEMO);
  const connection = await new CoreTraffic(page).dropChanges("/plugins/e2e-demo/settings");
  await plugins.fillSetting(DEMO, "Greeting", GREETING);
  await unsaved.expectField("Greeting", GREETING, false);
  await plugins.leaveSettings(DEMO);
  await unsaved.expectElsewhere(`${DEMO}: Greeting`);

  await app.settings.show("Files and tabs");
  await unsaved.expectElsewhere(`${DEMO}: Greeting`);
  await unsaved.follow();
  await expect(plugins.settingsOf(DEMO)).toBeVisible();
  await unsaved.expectField("Greeting", GREETING, false);

  await connection.restore();
  await unsaved.tryAgain();
  await app.settings.expectSaved();
  await unsaved.expectField("Greeting", GREETING, true);
  const { items } = (await (
    await request.get("/api/v1/plugins/settings")
  ).json()) as ListPluginSettingsResponseDto;
  const demo = items.find(({ pluginId }) => pluginId === "e2e-demo")?.settings;
  expect({ ...demo?.values, ...(isMobile ? demo?.sets.phone : {}) }).toMatchObject({ greeting: GREETING });
});

test("an order of the action bar that is not saved goes back, says why, and is made again", async ({
  page,
  request,
  isMobile,
}) => {
  const app = new FdashApp(page);
  const unsaved = new UnsavedSettings(app.settings);
  await openSettings(app, isMobile);
  await app.settings.openActionBar();
  const before = await app.actionBarSettings.items("While browsing");
  const connection = await new CoreTraffic(page).dropChanges("/me/settings");
  await app.actionBarSettings.moveWithKeys("While browsing", "Sort", "ArrowUp", 1);
  await unsaved.expectReason("Action bar");
  await expect.poll(() => app.actionBarSettings.items("While browsing")).toEqual(before);

  await app.settings.show("Appearance");
  await unsaved.expectElsewhere("Action bar");
  await unsaved.expectMarkedInList("Action bar");
  await unsaved.follow();
  await unsaved.expectReason("Action bar");

  await connection.restore();
  await unsaved.tryAgain();
  await app.settings.expectSaved();
  const after = await app.actionBarSettings.items("While browsing");
  expect(after.indexOf("Sort")).toBe(before.indexOf("Sort") - 1);
  const own = { actionBar: { browsing: expect.arrayContaining(["view.sortMenu"]) } };
  expect(await storedSettings(request)).toMatchObject(
    isMobile ? { sets: { phone: own } } : { settings: own },
  );
});
