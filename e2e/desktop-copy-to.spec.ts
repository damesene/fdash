import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { clearJobs, resetWorkRoot, WORK_ROOT } from "./fixtures/work-root.ts";
import { FdashApp } from "./pages/fdash-app.ts";

/**
 * Copy to with the folder picker (brief 11.5): when the other panel shows no folder, F5 asks for
 * the target; the picker lists open tabs first, then roots, and goes into folders.
 */

test.beforeEach(async ({ request }) => {
  await clearJobs(request);
  resetWorkRoot();
});

test("F5 without a target folder opens the folder picker, and the copy goes where it says", async ({
  page,
}) => {
  const app = new FdashApp(page);
  await app.open();
  await app.left.goTo("work:/src");
  await app.left.expectFolder("src");
  await app.left.click("a.txt");
  // The right panel shows the roots overview: the target is never guessed.
  await app.press("F5");
  await app.picker.expectOpen("Copy to folder");
  await app.picker.expectGroup("Copy to folder", "Open tabs", ["work:/src"]);
  await app.picker.expectGroup("Copy to folder", "Roots", ["media", "archive", "work"]);

  await app.picker.open("Copy to folder", "Roots", "work");
  await app.picker.expectFolder("Copy to folder", "work:/");
  await app.picker.openFolder("Copy to folder", "dst");
  await app.picker.expectFolder("Copy to folder", "work:/dst");
  await app.picker.up("Copy to folder");
  await app.picker.expectFolder("Copy to folder", "work:/");
  await app.picker.openFolder("Copy to folder", "dst");
  await app.picker.choose("Copy to folder");

  // Then the copy dialog confirms the target and the conflict policy, as for F5 with a target.
  await expect(app.fileDialog.targetField("Copy")).toHaveValue("work:/dst");
  await app.fileDialog.confirm("Copy");
  await app.fileDialog.expectClosed("Copy");
  const copied = join(WORK_ROOT, "dst", "a.txt");
  await expect.poll(() => (existsSync(copied) ? readFileSync(copied, "utf8") : null)).toBe("A");
});

test("the folder picker can be cancelled, and read-only roots cannot be chosen", async ({ page }) => {
  const app = new FdashApp(page);
  await app.open();
  await app.left.goTo("work:/src");
  await app.left.click("a.txt");
  await app.press("F5");
  await app.picker.open("Copy to folder", "Roots", "archive");
  await app.picker.expectFolder("Copy to folder", "archive:/");
  await app.picker.expectChooseDisabled("Copy to folder");
  await app.picker.cancel("Copy to folder");
  await app.picker.expectClosed("Copy to folder");
  await app.fileDialog.expectClosed("Copy");
});
