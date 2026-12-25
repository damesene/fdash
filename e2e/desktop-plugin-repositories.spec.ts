import { test } from "./fixtures/test.ts";
import { FdashApp } from "./pages/fdash-app.ts";
import { PluginRepositoriesPage } from "./pages/plugin-repositories-page.ts";
import { CLOCK, RepositoryServer } from "./pages/plugin-repositories-server.ts";

/**
 * Plugin repositories (ADR-0047) with a mouse, against a repository on this machine: the whole life of a plugin from
 * it, and a repository that is not there.
 */
test.describe.configure({ timeout: 180_000 });

const { name } = CLOCK;
const server = new RepositoryServer();

test.beforeAll(() => server.start());

test.afterAll(() => server.stop());

test("installs a plugin, updates it, goes back to an older version and uninstalls it", async ({ page }) => {
  const app = new FdashApp(page);
  const repositories = new PluginRepositoriesPage(page, app);
  const { plugins } = repositories;
  server.publish([{ version: "1.0.0" }]);
  await app.open();
  await repositories.open();
  await repositories.showTab("Available");
  await repositories.check();
  await repositories.search("no such plugin");
  await repositories.expectText("No plugin matches this search");
  await repositories.search("tells the time");
  await repositories.download(name, "Install 1.0.0…");
  await repositories.confirm(`Install ${name} 1.0.0?`, ["Ask for no permissions", "only plugins you trust"]);
  await plugins.expectListed(name, ["Installs after restart"]);
  await repositories.restart();
  await plugins.expectListed(name, ["Enabled", "Version 1.0.0", "From E2E plugins"]);

  const newest = { version: "1.1.0", network: ["time.example.org"] };
  server.publish([newest, { version: "1.0.0" }]);
  await repositories.check();
  await repositories.expectText("1 update available");
  await repositories.expectFirst(name);
  await repositories.download(name, "Update to 1.1.0…");
  await repositories.confirm(`Update ${name} from 1.0.0 to 1.1.0?`, [
    "New: Connect to time.example.org from the server",
  ]);
  await plugins.expectListed(name, ["Updates to 1.1.0 after restart"]);
  await repositories.restart();
  await plugins.expectListed(name, ["Version 1.1.0"]);

  await repositories.showTab("Available");
  await plugins.expectListed(name, ["Installed: version 1.1.0"]);
  await repositories.expectNoRemoval(name);
  await repositories.openVersions(name);
  await repositories.chooseVersion(name, "1.0.0");
  await repositories.confirm(`Update ${name} from 1.1.0 to 1.0.0?`, ["older than the installed one"]);
  await repositories.restart();
  await plugins.expectListed(name, ["Version 1.0.0"]);

  await plugins.remove(name, true);
  await plugins.expectListed(name, ["Removed after restart"]);
  await repositories.restart();
  await plugins.expectAbsent(name);
});

test("lists every version with the reason why one cannot be installed", async ({ page }) => {
  const app = new FdashApp(page);
  const repositories = new PluginRepositoriesPage(page, app);
  server.publish(
    [{ version: "2.0.0-beta.1" }, { version: "1.0.0" }, { version: "0.2.0", entry: { api: "^0.1.0" } }],
    { "0.1.0": "It was always late." },
  );
  await app.open();
  await repositories.open();
  await repositories.showTab("Available");
  await repositories.check();
  await repositories.openVersions(name);
  const stable = [
    /^1\.0\.0.*Install 1\.0\.0…$/,
    /^0\.2\.0.*Does not fit: .*\^0\.1\.0/,
    /It was always late\.$/,
  ];
  await repositories.expectVersions(name, stable);
  await repositories.showPrereleases(name);
  await repositories.expectVersions(name, [/^2\.0\.0-beta\.1Pre-release.*Install/, ...stable]);
});

test("says calmly that the repository has no plugins, or is not available; the installed plugins stay", async ({
  page,
}) => {
  const app = new FdashApp(page);
  const repositories = new PluginRepositoriesPage(page, app);
  server.publishNothing();
  await app.open();
  await repositories.open();
  await repositories.showTab("Available");
  await repositories.check();
  await repositories.expectText("The plugin repository has no plugins yet");
  await repositories.plugins.expectFooterOrder();
  server.unpublish();
  await repositories.check();
  await repositories.expectText(
    "This plugin repository is not available now. Installed plugins keep working.",
  );
  await repositories.showTab("Installed");
  await repositories.plugins.expectListed("Checksum", ["Enabled", "Built in"]);
});
