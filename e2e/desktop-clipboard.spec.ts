import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { clearJobs, resetWorkRoot, WORK_ROOT } from "./fixtures/work-root.ts";
import { FdashApp } from "./pages/fdash-app.ts";

/**
 * The clipboard (brief 11.5, M4): Ctrl+C and Ctrl+X store a draft on the server, the clipboard bar
 * lists drafts with Paste and Clear, a copy pastes again and again, a cut only once, and copying
 * while a draft exists offers "New clipboard" or "Add to existing".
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

test("copies with Ctrl+C, adds to the clipboard, pastes with Ctrl+V and from the bar", async ({ page }) => {
  const app = new FdashApp(page);
  await openWork(app);

  await app.left.click("a.txt");
  await app.press("Control+c");
  await app.clipboard.expectDrafts(["Copy: a.txt"]);

  // Copying again while a copy draft exists asks: new clipboard, or add to the existing one.
  await app.left.click("b.txt");
  await app.press("Control+c");
  await app.clipboard.choose("Add to existing");
  await app.clipboard.expectDrafts(["Copy: a.txt, b.txt"]);

  // Ctrl+V pastes the newest draft into the active panel's folder.
  await app.press("Tab");
  await app.right.expectFocused();
  await app.press("Control+v");
  await expect(app.right.row("a.txt")).toBeVisible();
  await expect(app.right.row("b.txt")).toBeVisible();
  expect(read("dst/b.txt")).toBe("B");

  // A copy draft stays and pastes again elsewhere.
  await app.clipboard.expectDrafts(["Copy: a.txt, b.txt"]);
  await app.right.goTo("work:/");
  await app.right.expectFolder("work");
  await app.clipboard.paste("Copy: a.txt, b.txt");
  await expect(app.right.row("a.txt")).toBeVisible();
  expect(read("a.txt")).toBe("A");

  await app.clipboard.clear("Copy: a.txt, b.txt");
  await app.clipboard.expectDrafts([]);
});

test("cuts with Ctrl+X; a cut draft is consumed by its first paste", async ({ page }) => {
  const app = new FdashApp(page);
  await openWork(app);
  await app.left.click("a.txt");
  await app.press("Control+c");
  await app.clipboard.expectDrafts(["Copy: a.txt"]);

  // A cut is never added to a copy draft: it starts its own clipboard.
  await app.left.click("b.txt");
  await app.press("Control+x");
  await app.clipboard.expectDrafts(["Cut: b.txt", "Copy: a.txt"]);

  await app.press("Tab");
  await app.clipboard.paste("Cut: b.txt");
  await expect(app.right.row("b.txt")).toBeVisible();
  await expect(app.left.row("b.txt")).toBeHidden();
  expect(existsSync(join(WORK_ROOT, "src", "b.txt"))).toBe(false);
  await app.clipboard.expectDrafts(["Copy: a.txt"]);
});

test("starts a new clipboard when asked, and the clipboard survives a reload", async ({ page }) => {
  const app = new FdashApp(page);
  await openWork(app);
  await app.left.click("a.txt");
  await app.press("Control+c");
  await app.clipboard.expectDrafts(["Copy: a.txt"]);
  await app.left.click("c.txt");
  await app.press("Control+c");
  await app.clipboard.choose("New clipboard");
  await app.clipboard.expectDrafts(["Copy: c.txt", "Copy: a.txt"]);

  await page.reload();
  await app.left.list.waitFor();
  await app.clipboard.expectDrafts(["Copy: c.txt", "Copy: a.txt"]);
});
