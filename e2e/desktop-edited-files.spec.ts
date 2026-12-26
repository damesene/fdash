import { readFileSync } from "node:fs";
import { join } from "node:path";
import { SONGS, writeSongs } from "./fixtures/tag-plugin.ts";
import { expect, test } from "./fixtures/test.ts";
import { WORK_ROOT } from "./fixtures/work-root.ts";
import { AccessibilityScan } from "./pages/accessibility-scan.ts";
import { FdashApp } from "./pages/fdash-app.ts";

/** A plugin's edits of files (ADR-0049) with a mouse: what the preview says of each, and what Run then changes. */
const FILE_MENU = "File actions";
const PLAN = "Tag three songs";
const [PLAIN, PICTURED, LINKED] = [SONGS.plain, SONGS.pictured, SONGS.linked].map(
  ({ name }) => `Change /work/songs/${name}`,
) as [string, string, string];

const content = (name: string) => readFileSync(join(WORK_ROOT, "songs", name), "utf8");

async function openPlan(app: FdashApp): Promise<void> {
  writeSongs();
  await app.open();
  await app.left.goTo("/work/songs");
  await app.left.expectFolder("songs");
  await app.left.click(SONGS.plain.name);
  await app.left.list.press("Shift+F10");
  await app.menus.choose(FILE_MENU, "Tag three songs");
}

test("the preview says what is the plugin's word, what is new and which files bytes come from", async ({
  page,
}) => {
  const app = new FdashApp(page);
  await openPlan(app);
  await app.plugins.expectDetails(PLAN, PLAIN, [
    "The plugin says it changes:",
    "Title: Old title → New title",
    "Year: (none) → 1999",
    "Comment: from a cassette → (none)",
    "32 B of it from the plugin.",
  ]);
  await app.plugins.expectDetails(PLAN, PICTURED, ["Also takes bytes from /work/songs/cover.jpg"]);
  await app.plugins.expectDetails(PLAN, LINKED, [
    "The plugin does not say what it changes.",
    "This file has 2 names (hard links).",
    "The modification time stays",
  ]);
  await app.plugins.expectTicked(PLAN, { [PLAIN]: true, [PICTURED]: true, [LINKED]: false });
});

for (const scheme of ["light", "dark"] as const)
  test(`the preview of edits has no accessibility violation in the ${scheme} theme`, async ({
    page,
  }, info) => {
    await page.emulateMedia({ colorScheme: scheme });
    const app = new FdashApp(page);
    await openPlan(app);
    await app.expectColours(scheme);
    await app.plugins.expectTicked(PLAN, { [PLAIN]: true });
    await new AccessibilityScan(page, info).expectNoViolations("preview of edits");
  });

test("Run changes the ticked files and leaves the one with another name as it is", async ({ page }) => {
  const app = new FdashApp(page);
  await openPlan(app);
  await app.plugins.runPlan(PLAN);
  await expect.poll(() => content(SONGS.pictured.name) === SONGS.pictured.after).toBe(true);
  await app.jobs.open();
  await app.jobs.expectStatus(PLAN, "Done");
  expect(content(SONGS.plain.name)).toBe(SONGS.plain.after);
  expect(content(SONGS.linked.name)).toBe(SONGS.linked.before);
});
