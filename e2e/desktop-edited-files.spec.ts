import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ODD_TUNES, writeManyTunes } from "./fixtures/many-songs.ts";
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

const MANY = "Tag many tunes";
const tune = (name: string) => `Change /work/tunes/${name}`;

async function openManyTunes(app: FdashApp): Promise<void> {
  writeManyTunes();
  await app.open();
  await app.left.goTo("/work/tune-start");
  await app.left.expectFolder("tune-start");
  await app.left.click("start.tune");
  await app.left.list.press("Shift+F10");
  await app.menus.choose(FILE_MENU, MANY);
}

test("among 1,000 edited files the odd ones are counted at the top and a press away", async ({
  page,
}, info) => {
  const app = new FdashApp(page);
  await openManyTunes(app);
  await app.plugins.expectOperationCount(MANY, 1000);
  await app.plugins.expectInCommon(MANY, "/work/tunes/Amber Tape 1", [
    "20 files",
    "Album: (none) → Amber Tape 1 · Artist: (none) → The Inventions · Year: (none) → 1970, in 20 files",
  ]);
  await app.plugins.expectFilters(MANY, [
    ...["All: 1000", "Hard links: 1", "Unlike the others: 2", "Changes not said: 1"],
  ]);
  await app.plugins.showOnly(MANY, "Unlike the others: 2", 2);
  await app.plugins.expectSaid(MANY, tune(ODD_TUNES.wrongYear), ["Unlike the others: Year: 1919"]);
  await app.plugins.expectSaid(MANY, tune(ODD_TUNES.wrongAlbum), ["Unlike the others: Album:", "Taep"]);
  await app.plugins.untick(MANY, tune(ODD_TUNES.wrongYear));
  await new AccessibilityScan(page, info).expectNoViolations("odd edits");
  await app.plugins.showOnly(MANY, "Hard links: 1", 1);
  await app.plugins.expectTicked(MANY, { [tune(ODD_TUNES.linked)]: false });
  await app.plugins.showOnly(MANY, "Changes not said: 1", 1);
  await app.plugins.expectDetails(MANY, tune(ODD_TUNES.silent), ["The plugin does not say what it changes."]);
  await app.plugins.showOnly(MANY, "All: 1000", 1000);
  await app.plugins.expectNoSidewaysScroll(MANY);
  await app.plugins.cancelPlan(MANY);
});

test("the keyboard walks through many edited files, unticks one and opens one", async ({ page }) => {
  const app = new FdashApp(page);
  await openManyTunes(app);
  const [first, second] = [ODD_TUNES.first, ODD_TUNES.second];
  await app.plugins.focusOperation(MANY, tune(first));
  await app.plugins.press("ArrowDown");
  await app.plugins.expectFocused(MANY, "checkbox", tune(second));
  await app.plugins.press("Space");
  await app.plugins.expectTicked(MANY, { [tune(first)]: true, [tune(second)]: false });
  await app.plugins.press("Tab");
  await app.plugins.press("ArrowUp");
  await app.plugins.expectFocused(MANY, "button", `Details of ${first.split("/")[1]}`);
  await app.plugins.press("Enter");
  await app.plugins.expectInCommon(MANY, "/work/tunes/Amber Tape 1", ["The plugin says it changes:"]);
  await app.plugins.cancelPlan(MANY);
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
