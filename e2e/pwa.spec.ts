import { expect, test } from "./fixtures/test.ts";
import { FdashApp } from "./pages/fdash-app.ts";
import { Pwa } from "./pages/pwa.ts";

/** The installable app (brief 11.9). Playwright's Chromium on 127.0.0.1 is a secure context. */

test.use({ serviceWorkers: "allow" });

test("links a valid manifest with icons and the title bar overlay", async ({ page }) => {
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
