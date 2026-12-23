import { join } from "node:path";
import { setWritable } from "./fixtures/folder-access.ts";
import { expect, test } from "./fixtures/test.ts";
import { WORK_ROOT } from "./fixtures/work-root.ts";
import { FdashApp } from "./pages/fdash-app.ts";

/**
 * The desktop's message band (owner decision 2026-12-21): a message starts at the left panel's
 * left edge and may run over the divider up to All jobs, never over it. While it shows it draws
 * the status line's surface over the whole band, covering both panels' counts and the divider, so
 * no texts overlap; when it goes, the counts show again. The phone is unchanged (mobile specs).
 */

async function openWork(app: FdashApp): Promise<void> {
  await app.open();
  await app.right.goTo("/work/dst");
  await app.right.expectFolder("dst");
  await app.left.goTo("/work/src");
  await app.left.expectFolder("src");
}

test("an info runs from the left panel's edge up to All jobs over both counts, which show again when it goes", async ({
  page,
}) => {
  const app = new FdashApp(page);
  await openWork(app);
  const counts = [app.left.status, app.right.status];
  await expect(app.left.status).toHaveText(/items?$/);
  await expect(app.right.status).toHaveText(/items?$/);
  await app.messages.expectCountsUncovered(counts);

  await app.left.click("b.txt");
  await app.press("Control+c");
  await app.messages.expectInfo("Copied 1 item to the clipboard.");
  await app.messages.expectBandSpan();
  await app.messages.expectBandCovers(counts);
  // The counts stay in the page for screen readers while covered.
  await expect(app.left.status).toHaveText(/items?$/);

  await app.messages.expectInfoGoes();
  await app.messages.expectCountsUncovered(counts);
});

test("an error keeps its X at the band's end; in narrow windows nothing overflows and All jobs stays clickable", async ({
  page,
}) => {
  const app = new FdashApp(page);
  await openWork(app);
  const target = join(WORK_ROOT, "dst");
  setWritable(target, false);
  try {
    await app.left.click("a.txt");
    await app.press("F5");
    await app.fileDialog.confirm("Copy");
    await app.fileDialog.expectClosed("Copy");
    await expect(app.messages.error).toHaveText(/^Failed: Copy "a.txt" to \/work\/dst/);
  } finally {
    setWritable(target, true);
  }
  await app.messages.expectBandSpan();
  await app.messages.expectDismissAtBandEnd();
  await app.messages.expectBandCovers([app.left.status, app.right.status]);

  // The dual layout down to a 900 px window (it stays dual while narrowing): the band still runs
  // from the left edge up to All jobs.
  for (const width of [1400, 940, 900]) {
    await app.resizeTo(width);
    await app.messages.expectBandSpan();
    await app.messages.expectDismissAtBandEnd();
  }
  // The page-overflow widths, narrow to the single layout and back: nothing overflows, the error
  // stays and the jobs button opens and closes the jobs.
  for (const width of [1400, 940, 900, 860, 412, 320, 1400]) {
    await app.resizeTo(width);
    await app.expectNoPageOverflow();
    await expect(app.messages.error).toBeVisible();
    await app.jobs.open();
    await app.jobs.closeFromBar();
  }
  await app.messages.expectBandSpan();

  await app.messages.dismissButton.click();
  await app.messages.expectNone(1000);
  await app.messages.expectCountsUncovered([app.left.status, app.right.status]);
});
