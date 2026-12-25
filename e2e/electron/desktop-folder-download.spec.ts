import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { DESKTOP_ROOT } from "../fixtures/desktop-app.ts";
import { DESKTOP_WORK, expectNoCoreErrors, launchOnWork } from "../fixtures/desktop-work.ts";
import { zipFileEntries } from "../pages/zip-files.ts";

/** The module `folder-download` in the desktop app: a plugin packs the folder and Electron saves the file. */
test("downloads a folder as an archive", async () => {
  const { dataDir, electron, app } = await launchOnWork();
  try {
    // Electron would ask where to save it.
    const target = join(DESKTOP_ROOT, "download.zip");
    const saved = electron.evaluate(
      ({ session }, path) =>
        new Promise<string>((resolve) => {
          session.defaultSession.once("will-download", (_event, item) => {
            item.setSavePath(path);
            item.once("done", (_done, state) => resolve(`${item.getFilename()} ${state}`));
          });
        }),
      target,
    );
    mkdirSync(join(DESKTOP_WORK, "photos"));
    writeFileSync(join(DESKTOP_WORK, "photos", "one.txt"), "1");
    await app.left.goTo("/work");
    await app.left.click("photos");
    await app.left.list.press("Shift+F10");
    await app.menus.choose("File actions", "Download");
    expect(await saved).toBe("photos.zip completed");
    expect(zipFileEntries(target)).toEqual({ "photos/": "", "photos/one.txt": "1" });
  } finally {
    await electron.close();
  }
  expectNoCoreErrors(dataDir);
});
