import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import {
  corePids,
  DESKTOP_ROOT,
  desktopExecutable,
  desktopLog,
  launchDesktopApp,
  prepareDesktopTree,
} from "../fixtures/desktop-app.ts";
import { listeningPorts, processTree, stillRunning } from "../fixtures/desktop-processes.ts";
import { FdashApp } from "../pages/fdash-app.ts";

/**
 * The life of the desktop app's core (ADR-0006, ADR-0041): it opens no port, a crash leaves the windows, which work
 * again with the next core, and nothing outlives the app.
 */
async function launch() {
  const { dataDir } = prepareDesktopTree();
  const executable = desktopExecutable(test.info().config.metadata);
  const { app: electron, page } = await launchDesktopApp(dataDir, executable);
  const app = new FdashApp(page);
  await expect(app.left.row("big")).toBeVisible({ timeout: 30_000 });
  return { dataDir, electron, app };
}

test("a crashed core is started again and the window goes on", async () => {
  const { dataDir, electron, app } = await launch();
  try {
    await app.left.goTo("/work/docs");
    await app.left.expectFolder("docs");
    const [first = 0] = corePids(dataDir);
    const processes = processTree(first);
    expect(processes).toContain(first);
    expect(listeningPorts(processes)).toEqual([]);

    process.kill(first, "SIGKILL");
    await expect.poll(() => corePids(dataDir).length, { timeout: 30_000 }).toBe(2);
    // The same page: what changes on the disk appears by the events of the new core.
    writeFileSync(join(DESKTOP_ROOT, "work", "docs", "later.txt"), "later");
    await app.left.goTo("/work");
    await app.left.expectFolder("work");
    await app.left.goTo("/work/docs");
    await app.left.click("later.txt");
    await app.press("F3");
    await expect(app.viewers.textOf("later.txt")).toHaveText("later");
    expect(stillRunning(processes)).toEqual([]);
  } finally {
    await electron.close();
  }
  expect(desktopLog(dataDir).map(({ msg }) => msg)).toContain("The fdash core exited unexpectedly");
});

test("nothing is left when the app is killed", async () => {
  const { dataDir, electron, app } = await launch();
  // Playwright may have started a shell that started the app, so the app says which process it is.
  const main = await electron.evaluate(() => process.pid);
  try {
    // A plugin process runs as well.
    await app.left.goTo("/work/docs");
    await app.left.click("readme.txt");
    await app.left.list.press("Shift+F10");
    await app.menus.choose("File actions", "Pack into zip…");
    await app.plugins.fillField("Pack into zip", "Archive name", "bundle");
    await app.plugins.confirmForm("Pack into zip");
    await app.plugins.runPlan("Pack into a zip archive");
    await expect(app.left.row("bundle.zip")).toBeVisible();
    const [core = 0] = corePids(dataDir);
    const processes = processTree(main);
    expect(processes).toContain(core);
    expect(processTree(core).length).toBeGreaterThan(1);
    process.kill(main, "SIGKILL");
    await expect.poll(() => stillRunning(processes), { timeout: 20_000 }).toEqual([]);
  } finally {
    // Playwright's own end of it.
    await electron.close().catch(() => undefined);
  }
});
