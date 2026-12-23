import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "./fixtures/test.ts";
import { patchSettings, rawNames, WORK_ROOT, writeRawName } from "./fixtures/work-root.ts";
import { FdashApp } from "./pages/fdash-app.ts";
import { InlineRenameEditor } from "./pages/inline-rename.ts";

/**
 * The M3 acceptance flows (brief 16): file commands run as background jobs in worker processes,
 * conflicts are asked about, and the job state survives closing the browser. Each test starts with
 * a known work root (`/work/src` on the left, `/work/dst` on the right) and no jobs.
 */

const read = (path: string) => readFileSync(join(WORK_ROOT, path), "utf8");

async function openWork(app: FdashApp): Promise<void> {
  await app.open();
  await app.right.goTo("/work/dst");
  await app.right.expectFolder("dst");
  await app.left.goTo("/work/src");
  await app.left.expectFolder("src");
}

test("after a delete the cursor goes to the row below; marked rows elsewhere leave it in place", async ({
  page,
}) => {
  // Owner decision 2026-12-21: the cursor takes the place of its deleted row, the row below it
  // (above at the end); deleting only marked rows away from the cursor does not move it.
  // Each delete waits for its dialog to close first: while it is open the panels are hidden from
  // the accessibility tree, so a hidden row would prove nothing yet.
  for (const name of ["d.txt", "e.txt"]) writeFileSync(join(WORK_ROOT, "src", name), name);
  const app = new FdashApp(page);
  await openWork(app);

  await app.left.click("b.txt");
  await app.press("F8");
  await app.fileDialog.confirm("Delete");
  await app.fileDialog.expectClosed("Delete");
  await expect(app.left.row("b.txt")).toBeHidden();
  await app.left.expectCursor("c.txt");

  await app.left.click("d.txt", ["Control"]);
  await app.left.click("e.txt", ["Control"]);
  await app.left.cursorTo("a.txt");
  await app.press("F8");
  await app.fileDialog.confirm("Delete");
  await app.fileDialog.expectClosed("Delete");
  await expect(app.left.row("e.txt")).toBeHidden();
  await app.left.expectCursor("a.txt");

  await app.left.click("c.txt");
  await app.press("F8");
  await app.fileDialog.confirm("Delete");
  await app.fileDialog.expectClosed("Delete");
  await expect(app.left.row("c.txt")).toBeHidden();
  await app.left.expectCursor("a.txt");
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
  // Enter runs the primary action, here Delete (owner decision 2026-12-21).
  await app.fileDialog.expectFocusedButton("Delete", "Delete");
  await app.press("Enter");
  await app.fileDialog.expectClosed("Delete");
  await expect(app.left.row("a.txt")).toBeHidden();
  expect(existsSync(join(WORK_ROOT, "src", "a.txt"))).toBe(false);

  // A job that ends is announced in the status line.
  await expect(app.notice).toHaveText('Done: Delete "a.txt"');
  await app.jobs.open();
  await app.jobs.expectStatus('Copy "a.txt" to /work/dst', "Done");
  await app.jobs.expectStatus('Move "b.txt" to /work/dst', "Done");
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

  // On a desktop the name is edited in its row (owner decision 2026-12-22).
  await app.left.click("a.txt");
  await app.press("Shift+F6");
  const editor = new InlineRenameEditor(app.left);
  await editor.fill("a.txt", "z.txt");
  await app.press("Enter");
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
  await app.jobs.expectStatus('Copy "c.txt" to /work/dst', "Done");
  expect(read("dst/c.txt")).toBe("C");
});

test("asks again when a second copy meets an existing file after the first was answered", async ({
  page,
}) => {
  // Question ids count per job (every job's first question is q1): answering the first job's must
  // not hide the second's (owner report 2026-12-21).
  const app = new FdashApp(page);
  await openWork(app);
  await app.left.click("c.txt");
  await app.press("F5");
  await app.fileDialog.confirm("Copy");
  await app.conflict.answer("Overwrite");
  await expect(app.conflict.dialog).toBeHidden();
  await app.left.click("c.txt");
  await app.press("F5");
  await app.fileDialog.confirm("Copy");
  await expect(app.conflict.dialog).toBeVisible();
  await app.conflict.answer("Skip");
  await expect(app.conflict.dialog).toBeHidden();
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
  await after.jobs.expectStatus('Copy "c.txt" to /work/dst', "Waiting for your answer");
  await after.jobs.run('Copy "c.txt" to /work/dst', "Answer");
  await after.conflict.answer("Skip");
  await after.jobs.expectStatus('Copy "c.txt" to /work/dst', "Done");
  expect(read("dst/c.txt")).toBe("old C");
  await second.close();
});

test("renames a name that is not UTF-8 and keeps its bytes", async ({ page }) => {
  // eslint-disable-next-line playwright/no-skipped-test -- the file the test needs cannot exist on Windows; Linux and CI run it.
  test.skip(process.platform === "win32", "Windows cannot store such a name (windows-support.md, T2)");
  // `bad<0xFF>.txt`: shown as `bad\xFF.txt`, edited as `bad%FF.txt` (ADR-0004). Such a name is
  // edited in the dialog on a desktop too, which explains the %XX form (decisions-log 2026-12-22).
  writeRawName("src", [0x62, 0x61, 0x64, 0xff, 0x2e, 0x74, 0x78, 0x74], "bytes");
  const app = new FdashApp(page);
  await openWork(app);
  await app.left.click("bad\\xFF.txt");
  await app.press("Shift+F6");
  await expect(app.fileDialog.nameField("Rename")).toHaveValue("bad%FF.txt");
  await app.fileDialog.fillName("Rename", "bad%FF.log");
  await app.fileDialog.confirm("Rename");
  await expect(app.left.row("bad\\xFF.log")).toBeVisible();
  await expect(app.left.row("bad\\xFF.txt")).toBeHidden();
  // On disk: the byte 0xFF, never the text `\xFF` or `%FF`.
  expect(rawNames("src")).toEqual(
    [
      Buffer.from("a.txt"),
      Buffer.from("b.txt"),
      Buffer.from([0x62, 0x61, 0x64, 0xff, 0x2e, 0x6c, 0x6f, 0x67]),
      Buffer.from("c.txt"),
    ]
      .map((name) => name.toString("hex"))
      .sort(),
  );
});

test("copies to a typed target with the default policy, never into the items' own folder", async ({
  page,
  request,
}) => {
  // The automatic fixture puts the default policy back after this test.
  await patchSettings(request, { defaultConflictPolicy: "overwrite" });
  const app = new FdashApp(page);
  await openWork(app);
  await app.left.click("c.txt");
  await app.press("F5");
  await app.fileDialog.expectConflictPolicy("Copy", "Overwrite");
  await expect(app.fileDialog.targetField("Copy")).toHaveValue("/work/dst");
  await app.fileDialog.fillTarget("Copy", "/work/src");
  await app.fileDialog.confirm("Copy");
  await app.fileDialog.expectError(
    "Copy",
    "The items are in this folder already; choose another target folder.",
  );
  await app.fileDialog.fillTarget("Copy", "/work/src/a.txt");
  await app.fileDialog.confirm("Copy");
  await app.fileDialog.expectError("Copy", "“/work/src/a.txt” is not a folder.");
  await app.fileDialog.fillTarget("Copy", "/work/dst");
  await app.fileDialog.confirm("Copy");
  await app.fileDialog.expectClosed("Copy");
  // Overwritten without a question, as the default policy says.
  await expect.poll(() => read("dst/c.txt")).toBe("C");

  // With both panels in the same folder, copy and move are off.
  await app.right.goTo("/work/src");
  await app.right.expectFolder("src");
  await app.right.click("a.txt");
  await expect(app.functionKey("Copy")).toBeDisabled();
  await expect(app.functionKey("Move")).toBeDisabled();
  await app.press("F5");
  await app.fileDialog.expectClosed("Copy");
});

test("cancels a waiting job from the drawer and removes it", async ({ page }) => {
  const app = new FdashApp(page);
  await openWork(app);
  await app.left.click("c.txt");
  await app.press("F5");
  await app.fileDialog.confirm("Copy");
  await expect(app.conflict.dialog).toBeVisible();
  await app.press("Escape");
  await app.jobsBar.expectAll("1 running", ["1"]);
  await app.jobs.open();
  await app.jobs.expectToggleControlsDrawer();
  const label = 'Copy "c.txt" to /work/dst';
  await app.jobs.expectStatus(label, "Waiting for your answer");
  await app.jobs.run(label, "Cancel");
  await app.jobs.expectStatus(label, "Cancelled");
  await expect(app.notice).toHaveText(`Cancelled: ${label}`);
  await app.jobs.expectNothingPending();
  await app.jobs.run(label, "Remove");
  await app.jobs.expectGone(label);
  expect(read("dst/c.txt")).toBe("old C");
});

test("uploads files and asks about names that exist", async ({ page }) => {
  const app = new FdashApp(page);
  await openWork(app);
  await app.upload([
    { name: "c.txt", content: "new C" },
    { name: "d.txt", content: "D" },
  ]);
  await expect(app.uploadConflict.dialog).toBeVisible();
  await app.uploadConflict.choose("Overwrite");
  await expect(app.uploadConflict.dialog).toBeHidden();
  // One job for both files, announced like any job (ADR-0029).
  await expect(app.notice).toHaveText("Done: Upload 2 items to /work/src");
  await expect(app.left.row("d.txt")).toBeVisible();
  // The chosen overwrite runs in the background after the question closed.
  await expect.poll(() => read("src/c.txt")).toBe("new C");
  expect(read("src/d.txt")).toBe("D");
});

test("a dialog whose request never answers can still be closed, and nothing runs (R-W1)", async ({
  page,
}) => {
  const app = new FdashApp(page);
  const plans = await app.traffic.holdRequests("/plans/transfer");
  await openWork(app);
  await app.left.click("a.txt");
  await app.press("F5");
  await app.fileDialog.confirm("Copy");
  await plans.expectHeld();
  await app.fileDialog.expectWaiting("Copy");
  await app.fileDialog.cancel("Copy");
  await app.fileDialog.expectClosed("Copy");
  await expect(app.notice).toHaveText(
    "Closed before fdash answered; if the action started anyway, it is listed under Jobs.",
  );
  await plans.release();
  // The app is usable again, and the abandoned copy never ran.
  await app.press("F7");
  await app.fileDialog.expectOpen("New folder");
  await app.press("Escape");
  await app.fileDialog.expectClosed("New folder");
  await app.jobs.expectNothingPending();
  expect(existsSync(join(WORK_ROOT, "dst", "a.txt"))).toBe(false);
});

test("shows why a path or a folder cannot be shown in the user's words, not the server's (R-W3)", async ({
  page,
}) => {
  const app = new FdashApp(page);
  await openWork(app);
  // A typed path that does not exist is opened and its listing error says why.
  await app.left.goTo("/work/nope");
  await expect(app.left.listError).toHaveText(
    /^Cannot show this folder\s*The item does not exist \(any more\)\.$/,
  );
  // The folder shown disappears: the listing error says why in the same words.
  await app.left.goTo("/work/src");
  await app.left.click("a.txt");
  rmSync(join(WORK_ROOT, "src"), { recursive: true });
  await app.press("Alt+R");
  await expect(app.left.listError).toHaveText(
    /^Cannot show this folder\s*The item does not exist \(any more\)\.$/,
  );
});

test("says why the settings cannot be loaded in the user's words, not the server's (R-W3)", async ({
  page,
}) => {
  const app = new FdashApp(page);
  await app.traffic.failRequests("/me/settings", "IO_ERROR");
  await app.open();
  await expect(app.notice).toHaveText(
    "Your settings could not be loaded; defaults are shown and saving is off. Reading or writing failed.",
  );
});
