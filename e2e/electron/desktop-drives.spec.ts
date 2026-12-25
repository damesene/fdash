import { renameSync } from "node:fs";
import { join, parse } from "node:path";
import { expect, test } from "@playwright/test";
import {
  DESKTOP_ROOT,
  desktopExecutable,
  launchDesktopApp,
  prepareDesktopTree,
} from "../fixtures/desktop-app.ts";
import { FdashApp } from "../pages/fdash-app.ts";
import { WindowFocus } from "../pages/window-focus.ts";

/** The drive of the repository: `D:\` is the root `d`, and Linux has one for its whole tree. */
const drive = parse(DESKTOP_ROOT).root;
const letter = drive.charAt(0);
const [driveRow, drivePath] =
  letter === "/"
    ? [/^File system$/, "/filesystem/"]
    : [new RegExp(`^${letter}:`, "i"), `/${letter.toLowerCase()}/`];

test("shows the drives beside the configured roots, and a root again that comes back", async () => {
  const { dataDir } = prepareDesktopTree();
  const { app: electron, page } = await launchDesktopApp(
    dataDir,
    desktopExecutable(test.info().config.metadata),
  );
  try {
    const app = new FdashApp(page);
    await expect(app.left.row("big")).toBeVisible({ timeout: 30_000 });
    await expect
      .poll(() => app.left.rowNames())
      .toEqual(expect.arrayContaining(["big", "work", expect.stringMatching(driveRow)]));
    const onDrive = DESKTOP_ROOT.slice(drive.length).split(/[\\/]/).join("/");
    await app.left.goTo(`${drivePath}${onDrive}/work/docs`);
    await expect(app.left.row("readme.txt")).toBeVisible();

    // The folder of a root goes away and comes back, as an unplugged drive does.
    await app.left.goTo("/work/docs");
    await app.left.expectFolder("docs");
    const work = join(DESKTOP_ROOT, "work");
    const focus = new WindowFocus(page);
    await focus.lose();
    // Windows refuses to rename a folder while the core still reads something in it.
    await expect(() => renameSync(work, `${work}-away`)).toPass();
    // The app's window has a focus of its own here: when it got it a moment ago, fdash has just loaded the
    // list and leaves out this return (`RETURN_RELOAD_INTERVAL_MS`). The next one counts.
    await expect(async () => {
      await focus.lose();
      await focus.regain();
      await expect(app.left.listError).toContainText("This drive or folder is not connected.", {
        timeout: 1000,
      });
    }).toPass({ timeout: 15_000 });
    renameSync(`${work}-away`, work);
    await app.reload();
    await expect(app.left.row("readme.txt")).toBeVisible();
  } finally {
    await electron.close();
  }
});
