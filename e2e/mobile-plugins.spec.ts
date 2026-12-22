import { existsSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "./fixtures/test.ts";
import { WORK_ROOT } from "./fixtures/work-root.ts";
import { FdashApp } from "./pages/fdash-app.ts";
import { PluginsPage } from "./pages/plugins-page.ts";

/**
 * Plugins on a phone (M5 L3): plugin commands are in More; Checksum hashes the selection and its
 * report opens from the jobs; a plugin's plan is previewed before it runs.
 */
const MORE = "More actions";
const DEMO = "E2E demo";
const FORM = "Name the folder";
const SHA_A = "559aead08264d5795d3909718cdd05abd49572e84fe55590eef31a88a08fdffd";
const SHA_B = "df7e70e5021544f4834bbee64a9e3789febc4be81470df629cad6ddb03320a5c";

async function openSrc(app: FdashApp): Promise<void> {
  await app.openSingle();
  await app.single.goTo("/work/src");
  await app.single.expectFolder("src");
}

test("hashes two selected files with Checksum from More and shows the report", async ({ page }) => {
  const app = new FdashApp(page);
  await openSrc(app);
  await app.single.longPressRow("a.txt");
  await app.single.tapRowIcon("b.txt");
  await app.single.expectSelected(["a.txt", "b.txt"]);
  await app.single.action(MORE);
  await app.menus.choose(MORE, "SHA-256 checksums");
  await app.jobs.open();
  await app.jobs.expectStatus("SHA-256 of 2 files", "Done");
  await app.jobs.run("SHA-256 of 2 files", "Report");
  await app.plugins.expectReportRows(
    "SHA-256 checksums",
    ["Name", "Size", "SHA-256"],
    [
      ["a.txt", "1", SHA_A],
      ["b.txt", "1", SHA_B],
    ],
  );
  await app.plugins.closeReport("SHA-256 checksums");
});

test("shows a slow plugin task's progress on the jobs bar", async ({ page }) => {
  const app = new FdashApp(page);
  await openSrc(app);
  await app.single.longPressRow("a.txt");
  await app.single.action(MORE);
  await app.menus.choose(MORE, "Slow task");
  // Its chip on the jobs bar fills with the progress, which its name says too.
  await expect(app.jobsBar.progress("Slow demo task")).toHaveAttribute("aria-valuenow", /^(25|50|75)$/);
  await expect(app.jobsBar.details("Slow demo task")).toHaveAccessibleName(
    /^Slow demo task: Running, (25|50|75) %$/,
  );
  await app.jobs.open();
  await app.jobs.expectStatus("Slow demo task", "Done");
});

test("previews a plugin's plan: Cancel changes nothing, Run creates the folder", async ({ page }) => {
  const app = new FdashApp(page);
  await openSrc(app);
  await app.single.longPressRow("a.txt");
  await app.single.action(MORE);
  await app.menus.choose(MORE, "Propose a folder");
  await app.plugins.expectOperations("Create from-plugin", ["Create folder /work/src/from-plugin"]);
  await app.plugins.cancelPlan("Create from-plugin");
  expect(existsSync(join(WORK_ROOT, "src", "from-plugin"))).toBe(false);

  await app.single.action(MORE);
  await app.menus.choose(MORE, "Propose a folder");
  await app.plugins.runPlan("Create from-plugin");
  await expect.poll(() => existsSync(join(WORK_ROOT, "src", "from-plugin"))).toBe(true);
});

test("an operation unticked in the preview is left out of the job", async ({ page }) => {
  const app = new FdashApp(page);
  await openSrc(app);
  await app.single.longPressRow("a.txt");
  await app.single.action(MORE);
  await app.menus.choose(MORE, "Propose two folders");
  await app.plugins.expectOperations("Create two folders", [
    "Create folder /work/src/first",
    "Create folder /work/src/second",
  ]);
  await app.plugins.untick("Create two folders", "Create folder /work/src/second");
  await app.plugins.runPlan("Create two folders");
  await expect.poll(() => existsSync(join(WORK_ROOT, "src", "first"))).toBe(true);
  await app.jobs.open();
  await app.jobs.expectStatus("Create two folders", "Done");
  expect(existsSync(join(WORK_ROOT, "src", "second"))).toBe(false);
});

test("a plugin's settings: a secret is write-only and the plugin reads them", async ({ page }) => {
  const app = new FdashApp(page);
  const plugins = new PluginsPage(page);
  await openSrc(app);
  await app.openSettings();
  await app.settings.openPlugins();
  await plugins.openSettings(DEMO);
  await plugins.expectSetting(DEMO, "Greeting", "Hello");
  await plugins.expectSetting(DEMO, "API key", "", "Not set");
  await plugins.fillSetting(DEMO, "Greeting", "Ahoy");
  await plugins.fillSetting(DEMO, "API key", "k-123");
  await plugins.saveSettings(DEMO);
  await plugins.openSettings(DEMO);
  await plugins.expectSetting(DEMO, "Greeting", "Ahoy");
  // The key is never sent back: the field stays empty and only says that one is stored.
  await plugins.expectSetting(DEMO, "API key", "", "Set.");
  await plugins.cancelSettings(DEMO);
  await plugins.close();
  await app.settings.cancel();
  await app.single.longPressRow("a.txt");
  await app.single.action(MORE);
  await app.menus.choose(MORE, "Greet");
  await expect(app.notice).toHaveText("Ahoy (key set)");
});

test("a plugin's form: refused until valid, then its answer leads to the plan", async ({ page }) => {
  const app = new FdashApp(page);
  await openSrc(app);
  await app.single.longPressRow("a.txt");
  await app.single.action(MORE);
  await app.menus.choose(MORE, "Name a folder…");
  await app.plugins.expectField(FORM, "Folder name", "named");
  await app.plugins.cancelForm(FORM);
  await app.single.action(MORE);
  await app.menus.choose(MORE, "Name a folder…");
  await app.plugins.fillField(FORM, "Folder name", "");
  await app.plugins.confirmForm(FORM);
  await app.plugins.expectRefused(FORM, "Folder name", "Required");
  // The core checks the answer again: a name longer than the schema allows stays in the form.
  await app.plugins.fillField(FORM, "Folder name", "x".repeat(41));
  await app.plugins.confirmForm(FORM);
  await app.plugins.expectRefused(FORM, "Folder name", "At most 40 characters");
  await app.plugins.fillField(FORM, "Folder name", "from-form");
  await app.plugins.confirmForm(FORM);
  await app.plugins.runPlan("Create from-form");
  await expect.poll(() => existsSync(join(WORK_ROOT, "src", "from-form"))).toBe(true);
});

test("plugin columns stay out of the phone's two-line rows", async ({ page }) => {
  const app = new FdashApp(page);
  await openSrc(app);
  await expect(app.single.row("a.txt")).toBeVisible();
  await expect(app.single.row("a.txt")).not.toContainText("chars");
});
