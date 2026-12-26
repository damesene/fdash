import { expect, test } from "./fixtures/test.ts";
import { writeZip } from "./fixtures/zip-file.ts";
import { AccessibilityScan } from "./pages/accessibility-scan.ts";
import { FdashApp } from "./pages/fdash-app.ts";
import { PluginsPage } from "./pages/plugins-page.ts";

/**
 * Automated accessibility scans of the single layout on a phone (m6-plan item 11, WCAG 2.2 AA):
 * axe-core checks the main states, in the light and the dark theme. A violation fails the test.
 */
const MORE = "More actions";
const ARCHIVE = "Archive";

for (const scheme of ["light", "dark"] as const) {
  test.describe(`in the ${scheme} theme`, () => {
    test.beforeEach(async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme });
    });

    test("single layout, selection mode, a drilled sheet menu and the places drawer", async ({
      page,
    }, info) => {
      writeZip("src", "docs.zip", { "readme.txt": "R" });
      const app = new FdashApp(page);
      const scan = new AccessibilityScan(page, info);
      await app.openSingle();
      await app.single.goTo("/work/src");
      await app.single.expectFolder("src");
      await app.expectColours(scheme);
      await scan.expectNoViolations("single layout");

      await app.single.longPressRow("docs.zip");
      await scan.expectNoViolations("action bar in selection mode");
      await app.single.action(MORE);
      await app.menus.expectOpen(MORE);
      await app.menus.openSubmenu(MORE, ARCHIVE, "tap");
      await app.menus.expectOpen(ARCHIVE);
      await scan.expectNoViolations("sheet menu, drilled into a category");
      await app.press("Escape");
      await app.menus.expectClosed(ARCHIVE);
      await app.single.done();

      await app.openPlaces();
      await scan.expectNoViolations("places drawer");
    });

    test("settings: the list, a page, the plugins and one of them", async ({ page }, info) => {
      const app = new FdashApp(page);
      const plugins = new PluginsPage(page);
      const scan = new AccessibilityScan(page, info);
      await app.openSingle();
      await app.openSettings();
      await scan.expectNoViolations("settings, the list");
      await app.settings.show("Files and tabs");
      await scan.expectNoViolations("settings, a page");
      await app.settings.openShortcuts();
      await scan.expectNoViolations("settings, shortcuts");
      await app.settings.openPlugins();
      await expect(plugins.plugin("E2E demo")).toBeVisible();
      await scan.expectNoViolations("settings, plugins");
      await plugins.openSettings("E2E demo");
      await scan.expectNoViolations("settings, a plugin");
    });
  });
}
