import { test } from "./fixtures/test.ts";
import { FdashApp } from "./pages/fdash-app.ts";
import { PluginRepositoriesPage } from "./pages/plugin-repositories-page.ts";
import { CLOCK, RepositoryServer } from "./pages/plugin-repositories-server.ts";

/** Plugin repositories (ADR-0047) on a phone, against a repository on this machine. */
test.describe.configure({ timeout: 180_000 });

const { name } = CLOCK;
const server = new RepositoryServer();

test.beforeAll(() => server.start());

test.afterAll(() => server.stop());

test("installs a chosen version of a plugin, updates it and uninstalls it", async ({ page }) => {
  const app = new FdashApp(page);
  const repositories = new PluginRepositoriesPage(page, app);
  const { plugins } = repositories;
  server.publish([{ version: "1.1.0" }, { version: "1.0.0" }]);
  await app.open();
  await repositories.open();
  await repositories.showTab("Available");
  await repositories.check();
  await repositories.openVersions(name);
  await repositories.chooseVersion(name, "1.0.0");
  await repositories.confirm(`Install ${name} 1.0.0?`, ["Ask for no permissions"]);
  await repositories.restart();
  await repositories.expectText("1 update available");
  await repositories.expectFirst(name);
  await repositories.download(name, "Update to 1.1.0…");
  await repositories.confirm(`Update ${name} from 1.0.0 to 1.1.0?`, ["only plugins you trust"]);
  await repositories.restart();
  await plugins.expectListed(name, ["Enabled", "Version 1.1.0"]);

  await repositories.showTab("Available");
  await repositories.expectNoRemoval(name);
  await repositories.showTab("Installed");
  await plugins.remove(name, true);
  await repositories.restart();
  await plugins.expectAbsent(name);
});

test("says calmly that the repository has no plugins, or is not available", async ({ page }) => {
  const app = new FdashApp(page);
  const repositories = new PluginRepositoriesPage(page, app);
  server.publishNothing();
  await app.open();
  await repositories.open();
  await repositories.showTab("Available");
  await repositories.check();
  await repositories.expectText("The plugin repository has no plugins yet");
  for (const width of [320, 412]) {
    await app.resizeTo(width);
    await repositories.plugins.expectFooterFits();
    await repositories.showTab("Installed");
    await repositories.plugins.expectFooterFits();
    await repositories.showTab("Available");
  }
  server.unpublish();
  await repositories.check();
  await repositories.expectText(
    "This plugin repository is not available now. Installed plugins keep working.",
  );
});
