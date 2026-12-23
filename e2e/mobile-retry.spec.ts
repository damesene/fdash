import { readFileSync } from "node:fs";
import { join } from "node:path";
import { setWritable } from "./fixtures/folder-access.ts";
import { expect, test } from "./fixtures/test.ts";
import { WORK_ROOT } from "./fixtures/work-root.ts";
import { FINGER } from "./pages/embedded-targets.ts";
import { FdashApp } from "./pages/fdash-app.ts";
import { RETRY, retryOnChip } from "./pages/retry-jobs.ts";

/**
 * Retry on a phone (the feature module `retry`, owner decisions 2026-12-21): a failed job's chip
 * and row lead with a finger-sized Retry that runs it again.
 */
const read = (path: string) => readFileSync(join(WORK_ROOT, path), "utf8");

test("a failed job's Retry, finger-sized on its chip and row, runs it again once the cause is fixed", async ({
  page,
}) => {
  const app = new FdashApp(page);
  await app.openSingle();
  await app.single.goTo("/work/src");
  await app.single.expectFolder("src");
  await app.single.longPressRow("a.txt");
  await app.single.action("Copy to clipboard");
  const target = join(WORK_ROOT, "dst");
  const label = 'Copy "a.txt" to /work/dst';
  await app.single.goTo("/work/dst");
  await app.single.expectFolder("dst");
  setWritable(target, false);
  try {
    await app.single.touch.tap(app.jobsBar.button("Copy · a.txt", "Start"));
    await expect(app.jobsBar.details(label)).toHaveAccessibleName(/: Failed/);
  } finally {
    setWritable(target, true);
  }
  await app.jobsBar.expectTargets(label, RETRY, "Remove", FINGER);
  await app.single.touch.tap(app.jobs.toggle);
  await app.jobs.expectRowTargets(label, RETRY, "Remove", FINGER);
  await app.single.touch.tap(app.jobs.toggle);
  await expect(app.jobs.region).toBeHidden();
  await app.single.touch.tap(retryOnChip(app.jobsBar, label));
  await app.jobsBar.expectChips([]);
  await expect(app.single.row("a.txt")).toBeVisible();
  expect(read("dst/a.txt")).toBe("A");
});
