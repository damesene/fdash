import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "./fixtures/test.ts";
import { WORK_ROOT } from "./fixtures/work-root.ts";
import { FdashApp } from "./pages/fdash-app.ts";
import { InvalidNameDialog } from "./pages/invalid-name-dialog.ts";

/**
 * Names a target root cannot store (G45). The e2e `work` root is declared with Windows name rules
 * (`FDASH_ROOTS ...:rw:windows`), like an SMB share: a copy of `what?.txt` is asked about in the
 * job's scan phase, before anything is written, and the answer decides the name.
 */

test("a copy asks about a name the target cannot store and uses the suggested name", async ({ page }) => {
  // eslint-disable-next-line playwright/no-skipped-test -- the file the test needs cannot exist on Windows; Linux and CI run it.
  test.skip(process.platform === "win32", "Windows cannot store the source name (windows-support.md, T2)");
  writeFileSync(join(WORK_ROOT, "src", "what?.txt"), "question");
  const app = new FdashApp(page);
  const invalidName = new InvalidNameDialog(page);
  await app.open();
  await app.right.goTo("/work/dst");
  await app.right.expectFolder("dst");
  await app.left.goTo("/work/src");
  await app.left.expectFolder("src");
  const before = readdirSync(join(WORK_ROOT, "dst"));

  await app.left.click("what?.txt");
  await app.press("F5");
  await app.fileDialog.confirm("Copy");
  await expect(invalidName.dialog).toBeVisible();
  await invalidName.expectSuggestion("what_.txt");
  // Asked before any byte is written.
  expect(readdirSync(join(WORK_ROOT, "dst"))).toEqual(before);

  await invalidName.answer("Use suggested name");
  await expect(invalidName.dialog).toBeHidden();
  const copied = join(WORK_ROOT, "dst", "what_.txt");
  await expect.poll(() => (existsSync(copied) ? readFileSync(copied, "utf8") : null)).toBe("question");
  expect(existsSync(join(WORK_ROOT, "dst", "what?.txt"))).toBe(false);
  await expect.poll(() => app.right.rowNames()).toContain("what_.txt");
});
