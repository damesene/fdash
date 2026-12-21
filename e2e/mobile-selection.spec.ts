import { existsSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "./fixtures/test.ts";
import { WORK_ROOT } from "./fixtures/work-root.ts";
import { FdashApp } from "./pages/fdash-app.ts";

/**
 * Brief 11.7 items 5, 6, 7 and 12 on a phone: long-press selection and ranges, taps on the type
 * icon that toggle (owner decision 2026-12-20), taps elsewhere that open, no tab swiping in
 * selection mode, the bottom action bar, haptic feedback, and the clipboard from the action bar
 * (drafts wait with the jobs: the jobs bar above the action bar and the jobs panel).
 */

/**
 * The action bar outside selection mode on the phone profile (412 px: eight icons and More), the
 * default list's first items, named by their commands; the rest of the list is in More.
 */
const BROWSING = [
  "New folder",
  "Select all",
  "Sort",
  "Refresh",
  "Copy to clipboard",
  "Cut to clipboard",
  "Rename",
  "Delete",
  "More actions",
];

/** The action bar in selection mode with `count` items of `size` selected. */
function selecting(count: number, size: string): string[] {
  return [
    "Done",
    `${count} selected, ${size}: selection options`,
    "Delete",
    "Copy to clipboard",
    "Cut to clipboard",
    "Rename",
    "Properties",
    "More actions",
  ];
}

async function openSrc(app: FdashApp): Promise<void> {
  await app.recordVibrations();
  await app.openSingle();
  await app.single.goTo("/work/src");
  await app.single.expectFolder("src");
}

test("long-press selects, icon taps toggle, a long-press on another item selects the range", async ({
  page,
}) => {
  const app = new FdashApp(page);
  await openSrc(app);
  await app.single.expectActions(BROWSING);

  await app.single.longPressRow("a.txt");
  await app.single.expectSelected(["a.txt"]);
  await app.expectVibrations(1);
  await app.single.expectActions(selecting(1, "1 B"));
  await app.single.expectActionEnabled("Rename", true);

  // A tap on the icon toggles; Rename needs exactly one item.
  await app.single.tapRowIcon("b.txt");
  await app.single.expectSelected(["a.txt", "b.txt"]);
  await app.single.expectActions(selecting(2, "2 B"));
  await app.single.expectActionEnabled("Rename", false);
  await app.single.tapRowIcon("b.txt");
  await app.single.expectSelected(["a.txt"]);

  // A long-press on another item selects everything from the last item touched.
  await app.single.tapRowIcon("a.txt");
  await app.single.expectSelected([]);
  await app.single.longPressRow("a.txt");
  await app.single.longPressRow("c.txt");
  await app.single.expectSelected(["a.txt", "b.txt", "c.txt"]);
  // Entering selection mode vibrated twice in total; extending it does not.
  await app.expectVibrations(2);

  // Escape leaves selection mode (the system back gesture too, see below).
  await app.press("Escape");
  await app.single.expectSelected([]);
  await app.single.expectActions(BROWSING);
});

test("a tap on the icon selects with nothing selected; Done ends selection mode", async ({ page }) => {
  const app = new FdashApp(page);
  await openSrc(app);
  await app.single.tapRowIcon("c.txt");
  await app.single.expectSelected(["c.txt"]);
  await app.expectVibrations(1);
  await app.single.expectSelectionSummary(1, "1 B");
  await app.single.done();
  await app.single.expectSelected([]);
  await app.single.expectActions(BROWSING);
});

test("in selection mode swiping does not change tabs; a tap on a name opens a folder", async ({ page }) => {
  const app = new FdashApp(page);
  await app.openSingle();
  await app.single.goTo("/media");
  await app.single.expectFolder("media");
  await app.single.newTab();
  await app.single.goTo("/work");
  await app.single.expectFolder("work");
  await app.single.longPressRow("src");
  await app.single.expectSelected(["src"]);
  await app.single.swipeRight();
  await expect(app.single.activeTab).toHaveAccessibleName("work");
  await app.single.expectFolder("work");
  await app.single.expectSelected(["src"]);
  await expect(app.single.tabs).toHaveCount(3);
  // A tap on the name opens the folder also during selection; the old folder's selection ends.
  await app.single.tapRow("src");
  await app.single.expectFolder("src");
  await app.single.expectSelected([]);
  // Out of selection mode swiping turns pages again.
  await app.single.swipeRight();
  await expect(app.single.activeTab).toHaveAccessibleName("media");
});

test("the system back gesture ends selection mode and leaves no history entry behind (W-11)", async ({
  page,
}) => {
  const app = new FdashApp(page);
  await openSrc(app);
  // Selection mode ended by Escape takes its history entry with it.
  await app.single.longPressRow("a.txt");
  await app.press("Escape");
  await app.single.expectSelected([]);
  await app.single.longPressRow("b.txt");
  await app.single.expectSelected(["b.txt"]);
  await app.goBack();
  await app.single.expectSelected([]);
  await app.expectInApp();
  await app.single.expectFolder("src");
  // Out of selection mode, back goes to the folder before (no step for the removed entry), then
  // leaves the app (brief 11.12).
  await app.goBack();
  await app.single.expectFolder("Roots");
  await app.goBack();
  await app.expectLeftApp();
});

test("copies with the action bar and pastes into another folder", async ({ page }) => {
  const app = new FdashApp(page);
  await openSrc(app);
  await app.single.longPressRow("a.txt");
  await app.single.action("Copy to clipboard");
  // The draft waits with the jobs: its chip on the jobs row and the status line's Jobs button say
  // so, the sheet lists it with Start and X.
  await expect(app.clipboard.waiting).toHaveAccessibleName("Jobs (1 waiting to start)");
  await app.single.checks.expectAboveStatusLine(app.jobsBar.region);
  await app.jobsBar.expectChips(["Copy · a.txt"]);
  await app.clipboard.expectDrafts(["Copy · a.txt"]);
  await app.clipboard.openList();
  // A row's Start and X have its chip's finger-sized targets.
  await app.jobs.expectRowTargets("Copy · a.txt", "Start", "Discard");
  await app.jobs.close();
  // Copying ends selection mode; Paste shows while a draft exists.
  await app.single.expectSelected([]);
  await app.single.goTo("/work/dst");
  await app.single.expectFolder("dst");
  // Paste takes its place at the head of the list while a draft exists; Delete moves to More.
  await app.single.expectActions(["Paste", ...BROWSING.slice(0, 7), "More actions"]);
  await app.single.action("Paste");
  await expect(app.single.row("a.txt")).toBeVisible();
  expect(existsSync(join(WORK_ROOT, "src", "a.txt"))).toBe(true);
  // The paste used the draft up, so Paste leaves the action bar again.
  await app.clipboard.expectDrafts([]);
  await app.single.expectActions(BROWSING);
});

test("Start in the jobs panel copies into the folder shown; Cut and Start moves; X discards", async ({
  page,
}) => {
  const app = new FdashApp(page);
  await openSrc(app);
  await app.single.longPressRow("a.txt");
  await app.single.action("Copy to clipboard");
  await app.single.goTo("/work/dst");
  await app.single.expectFolder("dst");
  await app.clipboard.start("Copy · a.txt");
  await expect(app.single.row("a.txt")).toBeVisible();
  expect(existsSync(join(WORK_ROOT, "src", "a.txt"))).toBe(true);
  // Start used the draft up.
  await app.clipboard.expectDrafts([]);

  // X discards a waiting copy.
  await app.single.longPressRow("a.txt");
  await app.single.action("Copy to clipboard");
  await app.clipboard.expectDrafts(["Copy · a.txt"]);
  await app.clipboard.discard("Copy · a.txt");
  await app.clipboard.expectDrafts([]);
  await app.jobsBar.expectChips([]);

  await app.single.goTo("/work/src");
  await app.single.expectFolder("src");
  await app.single.longPressRow("b.txt");
  await app.single.action("Cut to clipboard");
  await app.clipboard.expectDrafts(["Move · b.txt"]);
  await app.single.goTo("/work/dst");
  await app.single.expectFolder("dst");
  await app.clipboard.start("Move · b.txt");
  await expect(app.single.row("b.txt")).toBeVisible();
  await expect.poll(() => existsSync(join(WORK_ROOT, "src", "b.txt"))).toBe(false);
  await app.clipboard.expectDrafts([]);
});
