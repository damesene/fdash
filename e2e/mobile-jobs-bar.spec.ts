import { chmodSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "./fixtures/test.ts";
import { WORK_ROOT } from "./fixtures/work-root.ts";
import { FINGER } from "./pages/embedded-targets.ts";
import { FdashApp } from "./pages/fdash-app.ts";

/**
 * The jobs row on a phone (owner decisions 2026-12-21): above the low status line (which sits on
 * the action bar and ends with the wide Jobs button) while something is not finished, as many
 * chips as fit (newest on the left), each with finger-sized targets: Start or Retry from the
 * chip's start edge, X from its end edge, about 40 px wide over the label and never outside the
 * chip; the label between opens the job in the jobs panel.
 */
const MORE = "More actions";
const read = (path: string) => readFileSync(join(WORK_ROOT, path), "utf8");

async function openSrc(app: FdashApp): Promise<void> {
  await app.openSingle();
  await app.single.goTo("/work/src");
  await app.single.expectFolder("src");
}

async function copyDraft(app: FdashApp, name: string, existing: boolean): Promise<void> {
  await app.single.longPressRow(name);
  await app.single.action("Copy to clipboard");
  if (existing) await app.clipboard.choose("New clipboard");
}

test("taps on a chip's edge and 15 px inside it hit Start, which pastes in the folder shown", async ({
  page,
}) => {
  const app = new FdashApp(page);
  await openSrc(app);
  await copyDraft(app, "a.txt", false);
  await copyDraft(app, "b.txt", true);
  await app.jobsBar.expectChips(["Copy · b.txt", "Copy · a.txt"]);
  await app.single.checks.expectAboveStatusLine(app.jobsBar.region);
  await app.jobsBar.expectTargets("Copy · b.txt", "Start", "Discard", FINGER);
  await app.jobsBar.expectTargets("Copy · a.txt", "Start", "Discard", FINGER);

  // The label opens the job in the jobs panel.
  await app.single.touch.tap(app.jobsBar.details("Copy · a.txt"));
  await app.jobs.expectPanelAboveStatusLine();
  await app.jobs.expectCurrent("Copy · a.txt");
  await app.jobs.closeFromBar();

  // Start turns each waiting job itself into its copy: nothing waits afterwards.
  await app.single.goTo("/work/dst");
  await app.single.expectFolder("dst");
  await app.jobsBar.pressFromStart("Copy · b.txt", 15, true);
  await expect(app.single.row("b.txt")).toBeVisible();
  await app.jobsBar.pressFromStart("Copy · a.txt", 1, true);
  await expect(app.single.row("a.txt")).toBeVisible();
  expect(read("dst/a.txt")).toBe("A");
  await app.clipboard.expectDrafts([]);
  await app.jobsBar.expectChips([]);
});

test("as many chips fit on a phone as their narrowest allows, newest first; the row never scrolls sideways", async ({
  page,
}) => {
  const app = new FdashApp(page);
  await openSrc(app);
  await copyDraft(app, "a.txt", false);
  await copyDraft(app, "b.txt", true);
  await copyDraft(app, "c.txt", true);
  await app.single.longPressRow("a.txt");
  await app.single.action("Cut to clipboard");
  // The row is the screen's width now that the jobs button sits in the status line: four fit.
  await app.jobsBar.expectChips(["Move · a.txt", "Copy · c.txt", "Copy · b.txt", "Copy · a.txt"]);
  await app.jobsBar.expectAll("4 waiting to start", ["4"]);
  await app.jobsBar.expectNoSidewaysScroll();
  // At their narrowest, a chip's Start and X targets are still a finger each and never overlap.
  await app.jobsBar.expectTargets("Move · a.txt", "Start", "Discard", FINGER);
  await app.jobsBar.expectTargets("Copy · c.txt", "Start", "Discard", FINGER);
  // The wide Jobs button lies inside the low status line (owner decision 2026-12-21).
  await app.jobsBar.expectButtonInStatusLine();
  await app.expectNoPageOverflow();
});

test("a running job's chip fills with its progress and its X cancels it", async ({ page }) => {
  const app = new FdashApp(page);
  await openSrc(app);
  await app.single.longPressRow("a.txt");
  await app.single.action(MORE);
  await app.menus.choose(MORE, "Slow task");
  await expect(app.jobsBar.progress("Slow demo task")).toHaveAttribute("aria-valuenow", /^(0|25|50)$/);
  await app.single.touch.tap(app.jobsBar.button("Slow demo task", "Cancel"));
  await app.jobsBar.expectChips([]);
});

test("a failed job's chip stays until its X removes it", async ({ page }) => {
  const app = new FdashApp(page);
  await openSrc(app);
  await copyDraft(app, "a.txt", false);
  const target = join(WORK_ROOT, "dst");
  const label = 'Copy "a.txt" to /work/dst';
  await app.single.goTo("/work/dst");
  await app.single.expectFolder("dst");
  chmodSync(target, 0o555);
  try {
    await app.single.touch.tap(app.jobsBar.button("Copy · a.txt", "Start"));
    await expect(app.jobsBar.details(label)).toHaveAccessibleName(/: Failed/);
  } finally {
    chmodSync(target, 0o755);
  }
  // Start used the draft up: the failed copy is that job, nothing waits.
  await app.jobsBar.expectChips([label]);
  await app.jobsBar.expectAll("1 failed", ["1"]);
  // The error shows in the status line in the count's place; a tap opens the jobs and dismisses it.
  await expect(app.messages.error).toHaveText(/^Failed: Copy "a.txt" to \/work\/dst/);
  await app.messages.expectNoneInHeader();
  await app.single.touch.tap(app.messages.error);
  await app.jobs.expectPanelAboveStatusLine();
  await app.jobs.expectStatus(label, "Failed");
  await app.jobs.close();
  await app.messages.expectNone(1000);
  await expect(app.single.status).toBeVisible();
  await app.single.touch.tap(app.jobsBar.button(label, "Remove"));
  await app.jobsBar.expectChips([]);
});

test("a failed job's Retry runs it again once the cause is fixed", async ({ page }) => {
  const app = new FdashApp(page);
  await openSrc(app);
  await copyDraft(app, "a.txt", false);
  const target = join(WORK_ROOT, "dst");
  const label = 'Copy "a.txt" to /work/dst';
  await app.single.goTo("/work/dst");
  await app.single.expectFolder("dst");
  chmodSync(target, 0o555);
  try {
    await app.single.touch.tap(app.jobsBar.button("Copy · a.txt", "Start"));
    await expect(app.jobsBar.details(label)).toHaveAccessibleName(/: Failed/);
  } finally {
    chmodSync(target, 0o755);
  }
  await app.jobsBar.expectTargets(label, "Retry", "Remove", FINGER);
  await app.single.touch.tap(app.jobsBar.button(label, "Retry"));
  await app.jobsBar.expectChips([]);
  await expect(app.single.row("a.txt")).toBeVisible();
  expect(read("dst/a.txt")).toBe("A");
});

test("a finished job's chip lingers 3 s; Clear finished in the jobs panel keeps the failed job", async ({
  page,
}) => {
  const app = new FdashApp(page);
  await app.controlTime();
  await openSrc(app);
  await copyDraft(app, "a.txt", false);
  await copyDraft(app, "b.txt", true);
  const target = join(WORK_ROOT, "dst");
  const failed = 'Copy "a.txt" to /work/dst';
  const done = 'Copy "b.txt" to /work/dst';
  await app.single.goTo("/work/dst");
  await app.single.expectFolder("dst");
  chmodSync(target, 0o555);
  try {
    await app.single.touch.tap(app.jobsBar.button("Copy · a.txt", "Start"));
    await expect(app.jobsBar.details(failed)).toHaveAccessibleName(/: Failed/);
  } finally {
    chmodSync(target, 0o755);
  }

  // The page's clock stands still: the done chip leaves only when the test moves it on.
  await app.stopTime();
  await app.single.touch.tap(app.jobsBar.button("Copy · b.txt", "Start"));
  await expect.poll(() => existsSync(join(WORK_ROOT, "dst/b.txt"))).toBe(true);
  await app.jobsBar.expectDone(done, () => app.passTime(50));
  await app.passTime(2_000);
  await app.jobsBar.expectDone(done);
  await app.passTime(1_500);
  await app.jobsBar.expectChips([failed]);
  await app.runTime();

  await app.jobs.open();
  await app.jobs.expectPanelAboveStatusLine();
  await app.jobs.expectRows("Pending", [failed]);
  await app.jobs.expectRows("Finished", [done]);
  await app.jobs.expectStatus(done, "Done");
  await app.single.touch.tap(app.jobs.clearFinished);
  await app.jobs.expectRows("Finished", []);
  await app.jobs.expectRows("Pending", [failed]);
  await expect(app.jobs.action(failed, "Retry")).toBeVisible();
  await expect(app.jobs.clearFinished).toBeDisabled();
  await app.jobs.expectNoSidewaysScroll();
});
