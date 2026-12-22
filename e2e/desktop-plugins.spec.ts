import { existsSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "./fixtures/test.ts";
import { WORK_ROOT } from "./fixtures/work-root.ts";
import { FdashApp } from "./pages/fdash-app.ts";

/**
 * Plugins with a mouse (M5 L3): the built-in Checksum plugin hashes the selected files as a task
 * and shows its report; the installed test plugin `e2e-demo` proposes a plan, previewed before it
 * runs, and runs a slow task whose progress shows with the jobs.
 */
const FILE_MENU = "File actions";
const SHA_A = "559aead08264d5795d3909718cdd05abd49572e84fe55590eef31a88a08fdffd";
const SHA_B = "df7e70e5021544f4834bbee64a9e3789febc4be81470df629cad6ddb03320a5c";

test.use({ permissions: ["clipboard-read", "clipboard-write"] });

async function openSrc(app: FdashApp): Promise<void> {
  await app.open();
  await app.left.goTo("/work/src");
  await app.left.expectFolder("src");
}

test("hashes two selected files with Checksum and shows the report", async ({ page }) => {
  const app = new FdashApp(page);
  await openSrc(app);
  await app.left.click("a.txt", ["Control"]);
  await app.left.click("b.txt", ["Control"]);
  await app.left.expectSelected(["a.txt", "b.txt"]);
  await app.left.list.press("Shift+F10");
  await app.menus.expectOpen(FILE_MENU);
  await app.menus.choose(FILE_MENU, "SHA-256 checksums");
  await expect(app.notice).toHaveText(/^(Started|Done): SHA-256 of 2 files$/);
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
  await app.plugins.copyReport("SHA-256 checksums");
  await expect
    .poll(() => app.clipboardText())
    .toBe(`Name\tSize\tSHA-256\na.txt\t1\t${SHA_A}\nb.txt\t1\t${SHA_B}\n`);
  await app.plugins.closeReport("SHA-256 checksums");
  // The notice shows once the dialog no longer hides the page.
  await expect(app.notice).toHaveText("Report copied");
});

test("shows a slow plugin task's progress with the jobs", async ({ page }) => {
  const app = new FdashApp(page);
  await openSrc(app);
  await app.left.click("a.txt");
  await app.left.list.press("Shift+F10");
  await app.menus.choose(FILE_MENU, "Slow task");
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
  await app.left.click("a.txt");
  await app.left.list.press("Shift+F10");
  await app.menus.choose(FILE_MENU, "Propose a folder");
  await app.plugins.expectOperations("Create from-plugin", ["Create folder /work/src/from-plugin"]);
  await app.plugins.cancelPlan("Create from-plugin");
  expect(existsSync(join(WORK_ROOT, "src", "from-plugin"))).toBe(false);

  await app.left.click("a.txt");
  await app.left.list.press("Shift+F10");
  await app.menus.choose(FILE_MENU, "Propose a folder");
  await app.plugins.runPlan("Create from-plugin");
  await expect(app.left.row("from-plugin")).toBeVisible();
  expect(existsSync(join(WORK_ROOT, "src", "from-plugin"))).toBe(true);
});

test("an operation unticked in the preview is left out of the job", async ({ page }) => {
  const app = new FdashApp(page);
  await openSrc(app);
  await app.left.click("a.txt");
  await app.left.list.press("Shift+F10");
  await app.menus.choose(FILE_MENU, "Propose two folders");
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
