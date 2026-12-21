import { readdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "./fixtures/test.ts";
import { WORK_ROOT } from "./fixtures/work-root.ts";
import { FdashApp } from "./pages/fdash-app.ts";
import { InsecureContext } from "./pages/insecure-context.ts";

/**
 * Over plain HTTP the browser has no `crypto.randomUUID`; mutating requests still need an
 * idempotency key and new tab sets an id. The web app's id abstraction (`randomUuid`) falls back
 * to `crypto.getRandomValues` (decisions-log 2026-12-21).
 */

test("creates a folder and saves a tab set without crypto.randomUUID", async ({ page }) => {
  const insecure = new InsecureContext(page);
  await insecure.removeRandomUuid();
  const app = new FdashApp(page);
  await app.open();
  await insecure.expectRandomUuidMissing();
  await app.left.goTo("/work/src");
  await app.left.expectFolder("src");

  await app.left.click("a.txt");
  await app.press("F7");
  await app.fileDialog.fillName("New folder", "Plain HTTP");
  await app.fileDialog.confirm("New folder");
  await expect(app.left.row("Plain HTTP")).toBeVisible();
  expect(readdirSync(join(WORK_ROOT, "src"))).toContain("Plain HTTP");

  await app.left.openTabMenu("src");
  await app.menus.choose("Tab src", "Save tab set");
  await app.tabSetDialog.save("Insecure");
  await expect(app.notice).toHaveText("Tab set “Insecure” saved.");
});
