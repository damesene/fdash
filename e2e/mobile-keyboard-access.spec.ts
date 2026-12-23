import { join } from "node:path";
import { setWritable } from "./fixtures/folder-access.ts";
import { expect, test } from "./fixtures/test.ts";
import { WORK_ROOT } from "./fixtures/work-root.ts";
import { FdashApp } from "./pages/fdash-app.ts";
import { KeyboardAccess } from "./pages/keyboard-access.ts";

/**
 * Access on a phone (docs/progress/m6-accessibility.md, WCAG 2.2 AA): a keyboard attached to a
 * phone or tablet shows where the cursor is, and the low status line's buttons are targets of at
 * least 24 px that never overlap.
 */

test("on touch the cursor row is not drawn; a key on an attached keyboard draws it (item 4)", async ({
  page,
}) => {
  const app = new FdashApp(page);
  await app.openSingle();
  await app.single.goTo("/work/src");
  await app.single.expectFolder("src");
  await app.single.tapRowIcon("a.txt");
  await app.single.tapRowIcon("a.txt");
  await app.single.expectCursorDrawn("none");
  await app.single.list.focus();
  await app.press("ArrowDown");
  await app.single.expectCursorDrawn("active");
});

test("the status line's buttons are at least 24 px and never overlap (item 16)", async ({ page }) => {
  const app = new FdashApp(page);
  const keys = new KeyboardAccess(page);
  await app.openSingle();
  await app.single.goTo("/work/src");
  await app.single.expectFolder("src");
  await app.single.longPressRow("a.txt");
  await app.single.action("Copy to clipboard");
  await app.single.goTo("/work/dst");
  await app.single.expectFolder("dst");
  const target = join(WORK_ROOT, "dst");
  setWritable(target, false);
  try {
    await app.single.touch.tap(app.jobsBar.button("Copy · a.txt", "Start"));
    await expect(app.messages.error).toBeVisible();
  } finally {
    setWritable(target, true);
  }
  // The error (a button that opens the jobs) and the jobs button share the line.
  await keys.expectStatusLineTargets(app.messages.region, [app.jobs.toggle]);
});
