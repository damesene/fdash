import { expect, test } from "./fixtures/test.ts";
import { FdashApp } from "./pages/fdash-app.ts";
import { PluginsPage, POSTERS_PACKAGE } from "./pages/plugins-page.ts";

/**
 * Plugin administration and the controlled restart (M5 L4, brief 8.4, 8.8, 11.11): a package is
 * checked and confirmed with its permissions and the trust statement, waits for the restart with
 * its label and the Settings dot, comes in with "Restart now" (the overlay, then the page reloads
 * by itself), and is removed the same way. On both layouts, mouse and touch.
 */
test.describe.configure({ timeout: 180_000 });

const WAITING = "Plugin changes wait for a restart";

test("installs a plugin package after a restart and removes it after another", async ({ page }) => {
  const app = new FdashApp(page);
  const plugins = new PluginsPage(page);
  const openPlugins = async () => {
    await app.openSettings();
    await app.settings.openPlugins();
    await expect(plugins.dialog).toBeVisible();
  };
  await app.open();
  await app.header.expectAttention(null);
  await openPlugins();
  await plugins.expectEnabled("Checksum", true);
  await plugins.expectBuiltIn("Checksum", true);
  await plugins.expectFacts("Checksum", { Source: "Built in", State: "Enabled" });
  await plugins.expectRestartNotice(false);

  await plugins.install(POSTERS_PACKAGE);
  await plugins.expectListed(POSTERS_PACKAGE.name, ["Installs after restart"]);
  await plugins.expectFacts(POSTERS_PACKAGE.name, {
    "Allowed to": "Read your files; Connect to posters.example.org from the server",
    State: "Installs after restart",
  });
  await plugins.expectRestartNotice(true);
  await app.settings.close();
  await app.header.expectAttention(WAITING);

  await openPlugins();
  await plugins.restartNow();
  await app.header.expectAttention(null);
  await openPlugins();
  await plugins.expectEnabled(POSTERS_PACKAGE.name, true);
  await plugins.expectBuiltIn(POSTERS_PACKAGE.name, false);
  await plugins.expectFacts(POSTERS_PACKAGE.name, {
    Version: "1.0.0",
    Source: "Installed from a file",
    State: "Enabled",
  });
  await plugins.expectRestartNotice(false);

  await plugins.remove(POSTERS_PACKAGE.name, true);
  await plugins.expectListed(POSTERS_PACKAGE.name, ["Removed after restart"]);
  await plugins.restartNow();
  await openPlugins();
  await plugins.expectAbsent(POSTERS_PACKAGE.name);
  await plugins.expectRestartNotice(false);
});
