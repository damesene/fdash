import { expect, test } from "./fixtures/test.ts";
import { storedSettings } from "./fixtures/work-root.ts";
import { FdashApp } from "./pages/fdash-app.ts";
import { SettingsValues } from "./pages/settings-values.ts";

/** The values for every device and those for phones, looked after from a desktop (ADR-0053). */
test("a desktop starts with Everywhere, and what it sets for the phone is not used on it", async ({
  page,
  request,
}) => {
  const app = new FdashApp(page);
  const values = new SettingsValues(app.settings, "click");
  await app.open();
  await app.openSettings();
  await values.expectFor("Everywhere");
  await app.settings.chooseTheme("Light");
  await app.settings.expectSaved();
  await app.expectTheme("light");
  await values.showForByKey("Everywhere", "ArrowRight", "Phone");
  await values.expectChoice("Theme", "Light");
  await values.expectNoReset("Theme");
  await app.settings.chooseTheme("Dark");
  await app.settings.expectSaved();
  await values.expectAbout("Theme", "Changed for the phone, everywhere Light");
  await app.expectTheme("light");
  expect(await storedSettings(request)).toMatchObject({
    settings: { theme: "light" },
    sets: { phone: { theme: "dark" } },
  });
});

test("Everywhere names what the phone has and leads there; a reset puts each set back", async ({ page }) => {
  const app = new FdashApp(page);
  const values = new SettingsValues(app.settings, "click");
  await app.open();
  await app.openSettings();
  await app.settings.chooseTheme("Light");
  await values.showFor("Phone");
  await app.settings.chooseTheme("Dark");
  await app.settings.expectSaved();
  await values.showFor("Everywhere");
  await values.expectAbout("Theme", "Phone: Dark");
  await values.followNote("Phone: Dark");
  await values.reset("Theme");
  await values.expectChoice("Theme", "Light");
  await values.showFor("Everywhere");
  await values.expectAbout("Theme", /System follows/);
  await values.reset("Theme");
  await values.expectChoice("Theme", "System");
  await app.settings.expectSaved();
});
