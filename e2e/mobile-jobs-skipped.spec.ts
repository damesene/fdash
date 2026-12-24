import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "./fixtures/test.ts";
import { WORK_ROOT } from "./fixtures/work-root.ts";
import { FdashApp } from "./pages/fdash-app.ts";

/**
 * On a phone too a copy that skipped a file is not shown as a full success: here the user answers
 * the conflict with Skip.
 */
test("a copy whose conflict is answered with Skip says so on its chip, in the message and in the list", async ({
  page,
}) => {
  const app = new FdashApp(page);
  const label = 'Copy "c.txt" to /work/dst';
  await app.openSingle();
  await app.single.goTo("/work/src");
  await app.single.expectFolder("src");
  await app.single.longPressRow("c.txt");
  await app.single.action("Copy to clipboard");
  await app.single.goTo("/work/dst");
  await app.single.expectFolder("dst");
  await app.single.touch.tap(app.jobsBar.button("Copy · c.txt", "Start"));
  await expect(app.conflict.dialog).toBeVisible();
  // The page's clock stands still, so the chip and the message do not leave.
  await app.stopTime();
  await app.conflict.answer("Skip");
  await app.jobsBar.expectDone(label, () => app.passTime(50), "1 skipped");
  await app.messages.expectInfo(`Done, 1 skipped: ${label}`);
  await app.jobsBar.expectNoSidewaysScroll();
  await app.runTime();
  expect(readFileSync(join(WORK_ROOT, "dst/c.txt"), "utf8")).toBe("old C");

  await app.jobs.open();
  await app.jobs.expectRows("Finished", [label]);
  await app.jobs.expectStatus(label, "Done, 1 skipped");
  await app.jobs.expectNoSidewaysScroll();
});
