import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { clearJobs, resetWorkRoot, WORK_ROOT } from "./fixtures/work-root.ts";
import { FdashApp } from "./pages/fdash-app.ts";

/**
 * The M3 acceptance flows (brief 16): file commands run as background jobs in worker processes,
 * conflicts are asked about, and the job state survives closing the browser. Each test starts with
 * a known work root (`work:/src` on the left, `work:/dst` on the right) and no jobs.
 */

const read = (path: string) => readFileSync(join(WORK_ROOT, path), "utf8");

async function openWork(app: FdashApp): Promise<void> {
  await app.open();
  await app.right.goTo("work:/dst");
  await app.right.expectFolder("dst");
  await app.left.goTo("work:/src");
  await app.left.expectFolder("src");
}

test.beforeEach(async ({ request }) => {
  await clearJobs(request);
  resetWorkRoot();
});

test("copies with F5, moves with F6 and deletes with F8, each as a job", async ({ page }) => {
  const app = new FdashApp(page);
  await openWork(app);

  await app.left.click("a.txt");
  await app.press("F5");
  await app.fileDialog.expectOpen("Copy");
  await app.fileDialog.expectFocusedButton("Copy", "Copy");
  await app.press("Enter");
  await app.fileDialog.expectClosed("Copy");
  await expect(app.right.row("a.txt")).toBeVisible();
  expect(read("dst/a.txt")).toBe("A");

  await app.left.click("b.txt");
  await app.press("F6");
  await app.fileDialog.confirm("Move");
  await expect(app.right.row("b.txt")).toBeVisible();
  await expect(app.left.row("b.txt")).toBeHidden();
  expect(existsSync(join(WORK_ROOT, "src", "b.txt"))).toBe(false);

  await app.left.click("a.txt");
  await app.press("F8");
  await app.fileDialog.expectOpen("Delete");
  // Deleting starts on Cancel, so Enter alone deletes nothing.
  await app.fileDialog.expectFocusedButton("Delete", "Cancel");
  await app.fileDialog.confirm("Delete");
  await expect(app.left.row("a.txt")).toBeHidden();
  expect(existsSync(join(WORK_ROOT, "src", "a.txt"))).toBe(false);

  await app.jobs.open();
  await app.jobs.expectStatus('Copy "a.txt" to work:/dst', "Done");
  await app.jobs.expectStatus('Move "b.txt" to work:/dst', "Done");
  await app.jobs.expectStatus('Delete "a.txt"', "Done");
});

test("creates a folder with F7 and renames with Shift+F6", async ({ page }) => {
  const app = new FdashApp(page);
  await openWork(app);
  await app.left.click("a.txt");
  await app.press("F7");
  await app.fileDialog.fillName("New folder", "Reports");
  await app.fileDialog.confirm("New folder");
  await expect(app.left.row("Reports")).toBeVisible();

  await app.left.click("a.txt");
  await app.press("Shift+F6");
  await app.fileDialog.fillName("Rename", "z.txt");
  await app.fileDialog.confirm("Rename");
  await expect(app.left.row("z.txt")).toBeVisible();
  await expect(app.left.row("a.txt")).toBeHidden();
  expect(read("src/z.txt")).toBe("A");
});

test("asks about an existing file and follows the answer", async ({ page }) => {
  const app = new FdashApp(page);
  await openWork(app);
  await app.left.click("c.txt");
  await app.press("F5");
  await app.fileDialog.confirm("Copy");
  await app.conflict.answer("Overwrite");
  await app.jobs.open();
  await app.jobs.expectStatus('Copy "c.txt" to work:/dst', "Done");
  expect(read("dst/c.txt")).toBe("C");
});

test("shows the right job state after the browser is closed and opened again", async ({ browser }) => {
  const first = await browser.newContext();
  const before = new FdashApp(await first.newPage());
  await openWork(before);
  await before.left.click("c.txt");
  await before.press("F5");
  await before.fileDialog.confirm("Copy");
  await expect(before.conflict.dialog).toBeVisible();
  await first.close();

  // The job kept waiting in its worker while no browser was open.
  const second = await browser.newContext();
  const after = new FdashApp(await second.newPage());
  await after.open();
  // The question is asked again at once; closing it leaves the job waiting, as the drawer shows.
  await expect(after.conflict.dialog).toBeVisible();
  await after.press("Escape");
  await after.jobs.open();
  await after.jobs.expectStatus('Copy "c.txt" to work:/dst', "Waiting for your answer");
  await after.jobs.run('Copy "c.txt" to work:/dst', "Answer");
  await after.conflict.answer("Skip");
  await after.jobs.expectStatus('Copy "c.txt" to work:/dst', "Done");
  expect(read("dst/c.txt")).toBe("old C");
  await second.close();
});
