import { join } from "node:path";
import { setWritable } from "./fixtures/folder-access.ts";
import { expect, test } from "./fixtures/test.ts";
import { WORK_ROOT, writeHugeText, writeViewerFiles } from "./fixtures/work-root.ts";
import { AccessibilityScan } from "./pages/accessibility-scan.ts";
import { FdashApp } from "./pages/fdash-app.ts";
import { InlineRenameEditor } from "./pages/inline-rename.ts";
import { LargeText } from "./pages/large-text.ts";
import { PluginsPage } from "./pages/plugins-page.ts";

/**
 * Automated accessibility scans of the dual layout (m6-plan item 11, WCAG 2.2 AA): axe-core checks
 * the main states, in the light and the dark theme. A violation fails the test.
 */
const FILE_MENU = "File actions";

async function openWork(app: FdashApp): Promise<void> {
  await app.open();
  await app.right.goTo("/work/dst");
  await app.right.expectFolder("dst");
  await app.left.goTo("/work/src");
  await app.left.expectFolder("src");
}

for (const scheme of ["light", "dark"] as const) {
  test.describe(`in the ${scheme} theme`, () => {
    test.beforeEach(async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme });
    });

    test("browsing: selection, menus, path edit and typed text", async ({ page }, info) => {
      const app = new FdashApp(page);
      const scan = new AccessibilityScan(page, info);
      await openWork(app);
      await app.expectColours(scheme);
      await app.left.click("a.txt");
      await app.left.click("b.txt", ["Control"]);
      await scan.expectNoViolations("dual layout with a selection");

      await app.left.list.press("Shift+F10");
      await app.menus.expectOpen(FILE_MENU);
      await scan.expectNoViolations("file menu");
      await app.menus.close(FILE_MENU);

      await app.left.openTabMenu("src");
      await scan.expectNoViolations("tab menu");
      await app.press("Escape");
      await app.menus.expectClosed("Tab src");

      await app.left.focusCrumb("src");
      await app.press("Shift+F10");
      await app.menus.expectOpen("Path");
      await scan.expectNoViolations("path menu");
      await app.press("Escape");
      await app.menus.expectClosed("Path");

      await app.header.openMenu();
      await scan.expectNoViolations("app menu");
      await app.header.closeMenu();

      await app.left.list.focus();
      await app.press("Alt+L");
      await expect(app.left.pathField).toBeFocused();
      await scan.expectNoViolations("path edit");
      await app.press("Escape");

      await app.left.list.focus();
      await app.type("a");
      await scan.expectNoViolations("typed text");
    });

    test("dialogs: delete, new folder, rename in place and a conflict", async ({ page }, info) => {
      const app = new FdashApp(page);
      const scan = new AccessibilityScan(page, info);
      await openWork(app);
      await app.left.click("a.txt");
      await app.press("F8");
      await app.fileDialog.expectOpen("Delete");
      await scan.expectNoViolations("delete dialog");
      await app.press("Escape");
      await app.fileDialog.expectClosed("Delete");

      await app.press("F7");
      await app.fileDialog.expectOpen("New folder");
      await scan.expectNoViolations("new folder dialog");
      await app.press("Escape");
      await app.fileDialog.expectClosed("New folder");

      await app.press("F2");
      await new InlineRenameEditor(app.left).expectOpen("a.txt");
      await scan.expectNoViolations("rename in place");
      await app.press("Escape");

      await app.left.click("c.txt");
      await app.press("F5");
      await app.fileDialog.confirm("Copy");
      await expect(app.conflict.dialog).toBeVisible();
      await scan.expectNoViolations("conflict dialog");
      await app.press("Escape");
    });

    test("jobs: the panel with a failed and a waiting job", async ({ page }, info) => {
      const app = new FdashApp(page);
      const scan = new AccessibilityScan(page, info);
      await openWork(app);
      setWritable(join(WORK_ROOT, "dst"), false);
      try {
        await app.left.click("a.txt");
        await app.press("F5");
        await app.fileDialog.confirm("Copy");
        await expect(app.jobs.card('Copy "a.txt" to /work/dst')).toContainText("Failed");
      } finally {
        setWritable(join(WORK_ROOT, "dst"), true);
      }
      await app.left.click("c.txt");
      await app.press("F5");
      await app.fileDialog.confirm("Copy");
      await expect(app.conflict.dialog).toBeVisible();
      await app.press("Escape");
      await scan.expectNoViolations("jobs row and outcome card");
      await app.jobs.open();
      await scan.expectNoViolations("jobs panel");
    });

    test("settings, shortcuts recording and plugins", async ({ page }, info) => {
      const app = new FdashApp(page);
      const scan = new AccessibilityScan(page, info);
      await app.open();
      await app.openSettings();
      await scan.expectNoViolations("settings");
      await app.settings.openShortcuts();
      await expect(app.shortcuts.dialog).toBeVisible();
      await app.shortcuts.startRecording("Copy");
      await expect(app.shortcuts.recordingButton).toBeFocused();
      await scan.expectNoViolations("shortcuts while recording");
      await app.press("Escape");
      await app.settings.openPlugins();
      const plugins = new PluginsPage(page);
      await expect(plugins.dialog).toBeVisible();
      await scan.expectNoViolations("plugins page");
      await plugins.openSettings("E2E demo");
      await scan.expectNoViolations("a plugin's settings");
    });

    test("a plugin's form and a viewer", async ({ page }, info) => {
      const app = new FdashApp(page);
      const scan = new AccessibilityScan(page, info);
      writeViewerFiles();
      writeHugeText();
      await openWork(app);
      await app.left.click("a.txt");
      await app.left.list.press("Shift+F10");
      await app.menus.choose(FILE_MENU, "Name a folder…");
      await app.plugins.expectField("Name the folder", "Folder name", "named");
      await scan.expectNoViolations("plugin form");
      await app.plugins.cancelForm("Name the folder");

      await app.left.goTo("/work/texts");
      await app.left.expectFolder("texts");
      await app.left.cursorTo("hello.txt");
      await app.left.list.press("F3");
      await app.viewers.expectOpen("hello.txt", "Text viewer");
      await scan.expectNoViolations("text viewer");

      await app.left.click("huge.txt");
      await app.left.list.press("F3");
      await app.viewers.expectOpen("huge.txt", "Text viewer");
      const text = new LargeText(page, "huge.txt");
      await text.button("Line numbers").click();
      await text.expectNumbered();
      await text.button("Find").click();
      const find = text.panel("Find");
      await find.field.fill("huge");
      await find.field.press("Enter");
      await expect(find.outcome).toHaveText("1 of 150,000");
      await scan.expectNoViolations("large text with a search and line numbers");
      await text.button("Go to line").click();
      await scan.expectNoViolations("large text with the row Go to line");
      await text.button("Line numbers").click();
    });
  });
}
