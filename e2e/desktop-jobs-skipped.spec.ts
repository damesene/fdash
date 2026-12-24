import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "./fixtures/test.ts";
import { WORK_ROOT } from "./fixtures/work-root.ts";
import { FdashApp } from "./pages/fdash-app.ts";

/**
 * A copy that skipped a file is not shown as a full success: its chip, its row in the jobs list and
 * the message in the status line say how many items it skipped.
 */
test("a copy that skips an existing file says so on its chip, in the message and in the list", async ({
  page,
}) => {
  const app = new FdashApp(page);
  const label = 'Copy "c.txt" to /work/dst';
  await app.open();
  await app.right.goTo("/work/dst");
  await app.right.expectFolder("dst");
  await app.left.goTo("/work/src");
  await app.left.expectFolder("src");
  await app.left.click("c.txt");
  await app.press("F5");
  await app.fileDialog.chooseConflictPolicy("Copy", "Skip");
  // The page's clock stands still, so the chip and the message do not leave.
  await app.stopTime();
  await app.fileDialog.confirm("Copy");
  await app.jobsBar.expectDone(label, () => app.passTime(50), "1 skipped");
  await app.messages.expectInfo(`Done, 1 skipped: ${label}`);
  await app.runTime();
  expect(readFileSync(join(WORK_ROOT, "dst/c.txt"), "utf8")).toBe("old C");

  await app.jobs.open();
  await app.jobs.expectRows("Finished", [label]);
  await app.jobs.expectStatus(label, "Done, 1 skipped");
});
