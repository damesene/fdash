import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { buildScreensPlugin } from "../../tooling/sample-screens/build.mjs";
import { desktopExecutable, launchDesktopApp, prepareDesktopTree } from "../fixtures/desktop-app.ts";
import { DESKTOP_WORK } from "../fixtures/desktop-work.ts";
import { DescribedScreen } from "../pages/described-screen.ts";
import { DetachedWindow } from "../pages/detached-window.ts";
import { FdashApp } from "../pages/fdash-app.ts";

/** The desktop app with the sample screens and a file they open. */
async function launchWithScreens() {
  const { dataDir } = prepareDesktopTree();
  await buildScreensPlugin(join(dataDir, "core", "plugins", "sample-screens", "1.0.0"));
  mkdirSync(join(DESKTOP_WORK, "screens"), { recursive: true });
  writeFileSync(join(DESKTOP_WORK, "screens", "sample.screens"), "");
  return launchDesktopApp(dataDir, desktopExecutable(test.info().config.metadata));
}

/** The tab of a plugin in a window of its own in the desktop app (ADR-0038): the plugin's preview and job show in that window. */
test("a described screen moves to a new window, works there and comes back", async () => {
  const { app: electron, page } = await launchWithScreens();
  try {
    const app = new FdashApp(page);
    await expect(app.left.row("big")).toBeVisible({ timeout: 30_000 });
    const screen = new DescribedScreen(page, "Backup");
    await screen.openFromList(app);
    await screen.field("Name of the copy").fill("other.screens");
    const window = await DetachedWindow.openFromHeader(app, page, "Backup");
    const inWindow = new DescribedScreen(window.page, "Backup");
    await expect(inWindow.field("Name of the copy")).toHaveValue("other.screens");
    await inWindow.button("Back up").click();
    await window.app.plugins.runOpenedPlanInTime("Copy to other.screens");
    await inWindow.expectText("Copy: succeeded.");
    await expect(app.left.row("other.screens")).toBeVisible();
    await window.attachBack("Backup");
    await window.expectClosed();
    await screen.expectText("Copy: succeeded.");
  } finally {
    await electron.close();
  }
});

/** Electron asks nobody: a window whose page wants to stay just stays, with its text, while the main window has the tab again. */
test("the main window is loaded again while a plugin's window holds an unsent text", async () => {
  const { app: electron, page } = await launchWithScreens();
  try {
    const app = new FdashApp(page);
    await expect(app.left.row("big")).toBeVisible({ timeout: 30_000 });
    await new DescribedScreen(page, "Backup").openFromList(app);
    const window = await DetachedWindow.openFromHeader(app, page, "Backup");
    const inWindow = new DescribedScreen(window.page, "Backup");
    // Typing counts as the user's action, without which a page may not ask to stay.
    await inWindow.field("Name of the copy").fill("typed.screens");
    await window.holdAsWithUnsentText();
    await page.reload();
    await expect(app.right.tab("Backup")).toBeVisible({ timeout: 30_000 });
    // Nobody takes the tab of a window that the main one does not know any more.
    await window.attachBack("Backup");
    await window.expectMessage("The main window does not answer");
    await expect(inWindow.field("Name of the copy")).toHaveValue("typed.screens");
  } finally {
    await electron.close();
  }
});
