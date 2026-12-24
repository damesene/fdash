import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "./fixtures/test.ts";
import { LONG_FILE_NAME, WORK_ROOT } from "./fixtures/work-root.ts";
import { FdashApp } from "./pages/fdash-app.ts";
import { atEveryWidth } from "./pages/page-fit.ts";
import { Pwa } from "./pages/pwa.ts";
import { ShareTargetSharing } from "./pages/share-target-sharing.ts";

/**
 * The share target module (brief 11.9, OQ-9): other apps share files with the installed app, which
 * asks where they go. Playwright's Chromium on 127.0.0.1 is a secure context.
 */

test.use({ serviceWorkers: "allow" });

test("the manifest offers fdash as a share target for files", async ({ page }) => {
  const app = new FdashApp(page);
  const sharing = new ShareTargetSharing(page);
  await app.open();
  expect(await sharing.manifestShareTarget()).toMatchObject({
    action: "/share-target",
    method: "POST",
    enctype: "multipart/form-data",
    params: { files: [{ name: "files" }] },
  });
});

/** Shares two files and waits for the folder picker asking where they go. */
async function shareTwoFiles(app: FdashApp, pwa: Pwa, sharing: ShareTargetSharing): Promise<string> {
  await app.open();
  await pwa.expectWorkerControlsPage();
  await sharing.shareFiles([
    { name: "shared one.txt", content: "first" },
    { name: "shared two.txt", content: "second" },
  ]);
  const title = sharing.pickerTitle(2);
  await app.picker.expectOpen(title);
  return title;
}

test("files shared by another app are uploaded into the folder chosen in the picker", async ({ page }) => {
  const app = new FdashApp(page);
  const pwa = new Pwa(page);
  const title = await shareTwoFiles(app, pwa, new ShareTargetSharing(page));
  // A read-only root cannot take the files.
  await app.picker.open(title, "Roots", "archive");
  await app.picker.expectFolder(title, "/archive");
  await app.picker.expectChooseDisabled(title);
  await app.picker.up(title);
  await app.picker.open(title, "Roots", "work");
  await app.picker.openFolder(title, "dst");
  await app.picker.expectFolder(title, "/work/dst");
  await app.picker.choose(title);
  await app.picker.expectClosed(title);
  await expect(app.notice).toHaveText("Done: Upload 2 items to /work/dst");
  expect(readFileSync(join(WORK_ROOT, "dst", "shared one.txt"), "utf8")).toBe("first");
  expect(readFileSync(join(WORK_ROOT, "dst", "shared two.txt"), "utf8")).toBe("second");
  await app.showFolder("/work/dst", "dst");
  await app.expectEntry("shared one.txt");
  await app.expectEntry("shared two.txt");
  // Handled shares are gone: opening the app again asks nothing.
  await pwa.reload();
  await expect(await app.activeList()).toBeVisible();
  await app.picker.expectClosed(title);
});

test("cancelling the folder picker discards the shared files", async ({ page }) => {
  const app = new FdashApp(page);
  const pwa = new Pwa(page);
  const title = await shareTwoFiles(app, pwa, new ShareTargetSharing(page));
  await app.picker.cancel(title);
  await app.picker.expectClosed(title);
  await pwa.reload();
  await expect(await app.activeList()).toBeVisible();
  await app.picker.expectClosed(title);
  expect(existsSync(join(WORK_ROOT, "dst", "shared one.txt"))).toBe(false);
});

test("the folder picker asking where shared files go never makes the page overflow", async ({ page }) => {
  const app = new FdashApp(page);
  const pwa = new Pwa(page);
  const sharing = new ShareTargetSharing(page);
  await app.open();
  await pwa.expectWorkerControlsPage();
  await sharing.shareFiles([{ name: LONG_FILE_NAME, content: "shared" }]);
  const title = sharing.pickerTitle(1);
  await app.picker.expectOpen(title);
  await atEveryWidth(app, () => app.expectNoPageOverflow());
  await app.picker.open(title, "Roots", "work");
  await app.picker.expectFolder(title, "/work");
  await atEveryWidth(app, () => app.expectNoPageOverflow());
  await app.picker.cancel(title);
  await app.picker.expectClosed(title);
});
