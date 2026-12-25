import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import {
  DESKTOP_ROOT,
  desktopExecutable,
  LISTING_ENTRIES,
  launchDesktopApp,
  listingFile,
  prepareDesktopTree,
} from "../fixtures/desktop-app.ts";
import { FdashApp } from "../pages/fdash-app.ts";

/**
 * The desktop app (Electron, ADR-0006) end to end: the core in a process of its own, the page over
 * the IPC channel and the `fdash:` scheme. Run by `pnpm test:e2e:desktop` (needs `pnpm build` and a display, `xvfb-run` on a server; docs/testing.md "Desktop app"); `FDASH_DESKTOP_EXECUTABLE`
 * runs it against a packaged app.
 */
test("starts, lists 10,000 entries and copies a file as a job", async () => {
  const { dataDir } = prepareDesktopTree();
  const { app: electron, page } = await launchDesktopApp(
    dataDir,
    desktopExecutable(test.info().config.metadata),
  );
  try {
    const app = new FdashApp(page);
    await expect(app.left.row("big")).toBeVisible({ timeout: 30_000 });
    await app.header.expectRoomToDrag();
    await app.header.expectLineBelowWindowButtons();
    await app.left.goTo("/big");
    await expect(app.left.row(listingFile(0))).toBeVisible();
    await app.press("End");
    await app.left.expectCursor(listingFile(LISTING_ENTRIES - 1));

    await app.right.goTo("/work/target");
    await app.right.expectFolder("target");
    await app.left.goTo("/work/docs");
    await app.left.expectFolder("docs");
    await app.left.click("readme.txt");
    await app.press("F5");
    await app.fileDialog.expectOpen("Copy");
    await app.fileDialog.confirm("Copy");
    await expect(app.right.row("readme.txt")).toBeVisible();
    const copied = join(DESKTOP_ROOT, "work", "target", "readme.txt");
    expect(existsSync(copied) && readFileSync(copied, "utf8")).toBe("hello from the desktop app\n");
    // The web bundle and the core report the same build (M6-1): a packaged app never offers a reload.
    await expect(app.reloadButton).toBeHidden();
  } finally {
    await electron.close();
  }
  // The core's output and the main process's own entries reach the log file (docs/architecture/desktop.md "Logs").
  const log = readFileSync(join(dataDir, "logs", "fdash.log"), "utf8");
  expect(log).toContain('"msg":"fdash desktop starting"');
  expect(log).toContain('"msg":"fdash desktop core started"');
  expect(log).toContain('"msg":"The fdash core stopped"');
});

test("opens a viewer whose page and file come through fdash:", async () => {
  const { dataDir } = prepareDesktopTree();
  const { app: electron, page } = await launchDesktopApp(
    dataDir,
    desktopExecutable(test.info().config.metadata),
  );
  try {
    const app = new FdashApp(page);
    await expect(app.left.row("big")).toBeVisible({ timeout: 30_000 });
    await app.left.goTo("/work/docs");
    await app.left.click("readme.txt");
    await app.press("F3");
    await app.viewers.expectOpen("readme.txt", "Text viewer");
    await app.viewers.expectPageFrom("readme.txt", "Text viewer", "fdash://");
    await expect(app.viewers.textOf("readme.txt")).toHaveText("hello from the desktop app\n");
    // Over the window its header is the window's title bar; Playwright's click would also reach a button under the
    // OS buttons, so its place is checked first.
    await app.viewers.setFullWindow("readme.txt", true);
    await app.viewers.expectClearOfWindowButtons("readme.txt");
    await app.viewers.close("readme.txt");
  } finally {
    await electron.close();
  }
});
