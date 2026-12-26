import { expect, test } from "./fixtures/test.ts";
import { storedSettings } from "./fixtures/work-root.ts";
import { FdashApp } from "./pages/fdash-app.ts";
import { PluginsPage } from "./pages/plugins-page.ts";
import { SettingsByFinger } from "./pages/settings-by-finger.ts";
import { SettingsValues } from "./pages/settings-values.ts";

/**
 * The settings on a phone, with a finger alone (owner 2026-12-26: "possible to control on a phone too"): the way in
 * and back, every kind of control, the search, plugins, the action bar, and that everything fits.
 */
const DEMO = "E2E demo";

test("system back goes from a plugin to the plugins where they were left, to the list, and out", async ({
  page,
}) => {
  const app = new FdashApp(page);
  const finger = new SettingsByFinger(page, app.settings);
  const plugins = new PluginsPage(page);
  await app.openSingle();
  await app.openSettings();
  await finger.expectList();
  await finger.openCategory("Plugins");
  await expect(plugins.plugin("Zip archives")).toBeVisible();
  const place = await finger.scrollToEnd();
  await finger.tapTexts("Zip archives", 0.9);
  await finger.expectScrolledTo(0);
  await app.goBack();
  await expect(plugins.dialog).toBeVisible();
  await finger.expectScrolledTo(place);
  await app.goBack();
  await finger.expectList();
  await app.goBack();
  await expect(app.settings.dialog).toBeHidden();
});

test("a tap beside a plugin's switch turns it over, a tap on its texts opens it", async ({ page }) => {
  const app = new FdashApp(page);
  const finger = new SettingsByFinger(page, app.settings);
  const plugins = new PluginsPage(page);
  await app.openSingle();
  await app.openSettings();
  await finger.openCategory("Plugins");
  await finger.tapAboveSwitch(DEMO, 5);
  await finger.expectSwitch(DEMO, false);
  await expect(plugins.dialog).toBeVisible();
  await finger.tapAboveSwitch(DEMO, 5);
  await finger.expectSwitch(DEMO, true);
  await finger.tapTexts(DEMO, 0.95);
  await finger.expectSwitch(DEMO, true);
});

test("the search finds a setting and it is changed among the results", async ({ page }) => {
  const app = new FdashApp(page);
  const finger = new SettingsByFinger(page, app.settings);
  await app.openSingle();
  await app.openSettings();
  await app.settings.find("theme");
  await app.settings.choice("Theme").selectOption({ label: "Dark" });
  await app.settings.expectSaved();
  await app.expectTheme("dark");
  await app.goBack();
  await finger.expectList();
});

test("the on-screen keyboard leaves the edited field and the strip in view", async ({ page }) => {
  const app = new FdashApp(page);
  const finger = new SettingsByFinger(page, app.settings);
  const plugins = new PluginsPage(page);
  await app.openSingle();
  await app.openSettings();
  await finger.openCategory("Plugins");
  await finger.tapTexts(DEMO, 0.5);
  await finger.tapField("Greeting");
  await app.showKeyboard();
  await finger.expectFieldInView("Greeting");
  await plugins.fillSetting(DEMO, "Greeting", "Ahoy");
  await app.settings.expectSaved();
});

test("the action bar is arranged without dragging", async ({ page }) => {
  const app = new FdashApp(page);
  const finger = new SettingsByFinger(page, app.settings);
  await app.openSingle();
  await app.openSettings();
  await finger.openCategory("Action bar");
  await app.actionBarSettings.openMoveMenu("While browsing", "Sort");
  await app.menus.choose("Move Sort", "Move to top");
  await app.actionBarSettings.save();
  await app.settings.close();
  await app.single.expectFirstAction("Sort");
});

for (const [name, width, height] of [
  ["a narrow phone", 360, 740],
  ["a phone on its side", 740, 360],
] as const) {
  test(`every page fits ${name}`, async ({ page }) => {
    const app = new FdashApp(page);
    const finger = new SettingsByFinger(page, app.settings);
    const plugins = new PluginsPage(page);
    await app.open();
    await app.resizeTo(width, height);
    await app.openSettings();
    await finger.expectFitsWidth();
    for (const category of [
      "Appearance",
      "Files and tabs",
      "Layout and input",
      "Keyboard shortcuts",
      "Action bar",
      "File types",
      "About fdash",
      "Plugins",
    ] as const) {
      await app.settings.show(category);
      await finger.expectFitsWidth();
      await app.settings.expectStatusOnScreen("Changes are saved at once.");
    }
    await plugins.openSettings("Image viewer");
    await finger.expectFitsWidth();
  });
}

test("a value changed on the phone is used there and nowhere else, until it is reset", async ({
  page,
  request,
}) => {
  const app = new FdashApp(page);
  const finger = new SettingsByFinger(page, app.settings);
  const values = new SettingsValues(app.settings, "tap");
  await app.openSingle();
  await app.openSettings();
  await finger.openCategory("Appearance");
  await values.expectFor("Phone");
  await app.settings.chooseTheme("Dark");
  await app.settings.expectSaved();
  await app.expectTheme("dark");
  await values.expectAbout("Theme", "Changed for the phone, everywhere System");
  expect(await storedSettings(request)).toMatchObject({
    settings: { theme: "system" },
    sets: { phone: { theme: "dark" } },
  });
  await values.showFor("Everywhere");
  await values.expectChoice("Theme", "System");
  await app.settings.chooseTheme("Light");
  await app.settings.expectSaved();
  // The phone keeps its own value while it has one.
  await app.expectTheme("dark");
  await values.showFor("Phone");
  await values.reset("Theme");
  await values.expectChoice("Theme", "Light");
  await app.expectTheme("light");
});

test("a setting of a plugin has a value for the phone and one for everywhere", async ({ page }) => {
  const app = new FdashApp(page);
  const finger = new SettingsByFinger(page, app.settings);
  const plugins = new PluginsPage(page);
  const values = new SettingsValues(app.settings, "tap");
  await app.openSingle();
  await app.openSettings();
  await finger.openCategory("Plugins");
  await finger.tapTexts(DEMO, 0.5);
  await values.expectFor("Phone");
  await plugins.fillSetting(DEMO, "Greeting", "Ahoy");
  await app.settings.expectSaved();
  await values.showFor("Everywhere");
  await plugins.expectSetting(DEMO, "Greeting", "Hello");
  await values.showFor("Phone");
  await plugins.expectSetting(DEMO, "Greeting", "Ahoy");
  await values.reset("Greeting");
  await plugins.expectSetting(DEMO, "Greeting", "Hello");
});
