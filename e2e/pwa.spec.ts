import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "./fixtures/test.ts";
import { WORK_ROOT } from "./fixtures/work-root.ts";
import { FdashApp } from "./pages/fdash-app.ts";
import { Pwa } from "./pages/pwa.ts";

/** The installable app (brief 11.9). Playwright's Chromium on 127.0.0.1 is a secure context. */

test("links a valid manifest with icons, a share target for files and the title bar overlay", async ({
  page,
}) => {
  const app = new FdashApp(page);
  const pwa = new Pwa(page);
  await app.open();
  const manifest = await pwa.manifest();
  expect(manifest.url).toBe("/manifest.webmanifest");
  expect(manifest.contentType).toMatch(/^application\/manifest\+json/);
  expect(manifest.body).toMatchObject({ name: "fdash", start_url: "/", scope: "/", display: "standalone" });
  // An installed desktop app draws its tabs in the title bar next to the OS window buttons; where
  // the overlay is not supported, `display` applies (ADR-0028).
  expect(manifest.body.display_override).toEqual(["window-controls-overlay"]);
  const sizes = (manifest.body.icons ?? []).map((icon) => icon.sizes);
  expect(sizes).toEqual(expect.arrayContaining(["192x192", "512x512"]));
  for (const icon of manifest.body.icons ?? []) {
    const file = await pwa.fetchFile(icon.src);
    expect(file.status, icon.src).toBe(200);
    expect(file.contentType, icon.src).toContain(icon.type ?? "image/");
  }
  expect(manifest.body.share_target).toMatchObject({
    action: "/share-target",
    method: "POST",
    enctype: "multipart/form-data",
    params: { files: [{ name: "files" }] },
  });
});

test("the service worker activates and never keeps an old page after a new build", async ({ page }) => {
  const app = new FdashApp(page);
  const pwa = new Pwa(page);
  await app.open();
  await pwa.expectWorkerControlsPage();
  await pwa.expectFirstBuild();
  // The first build's page is cached now; a reload still asks the network first.
  await pwa.serveNewBuild();
  const reload = await pwa.reload();
  expect(reload.fromServiceWorker).toBe(true);
  await pwa.expectNewBuild();
  await expect(app.left.list).toBeVisible();
});

test("the app shell opens offline and core calls fail with a message", async ({ page }) => {
  const app = new FdashApp(page);
  const pwa = new Pwa(page);
  await app.open();
  await pwa.expectWorkerControlsPage();
  await pwa.setOffline(true);
  try {
    const reload = await pwa.reload();
    expect(reload.fromServiceWorker).toBe(true);
    await expect(app.shell).toBeVisible();
    await expect(app.left.listError).toContainText("Cannot show this folder");
  } finally {
    await pwa.setOffline(false);
  }
  await pwa.reload();
  await expect(app.left.row("work")).toBeVisible();
});

/** Shares two files and waits for the folder picker asking where they go. */
async function shareTwoFiles(app: FdashApp, pwa: Pwa): Promise<string> {
  await app.open();
  await pwa.expectWorkerControlsPage();
  await pwa.shareFiles([
    { name: "shared one.txt", content: "first" },
    { name: "shared two.txt", content: "second" },
  ]);
  const title = pwa.sharePickerTitle(2);
  await app.picker.expectOpen(title);
  return title;
}

test("files shared by another app are uploaded into the folder chosen in the picker", async ({ page }) => {
  const app = new FdashApp(page);
  const pwa = new Pwa(page);
  const title = await shareTwoFiles(app, pwa);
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
  const title = await shareTwoFiles(app, pwa);
  await app.picker.cancel(title);
  await app.picker.expectClosed(title);
  await pwa.reload();
  await expect(await app.activeList()).toBeVisible();
  await app.picker.expectClosed(title);
  expect(existsSync(join(WORK_ROOT, "dst", "shared one.txt"))).toBe(false);
});
