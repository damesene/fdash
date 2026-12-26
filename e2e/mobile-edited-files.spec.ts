import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ODD_TUNES, writeManyTunes } from "./fixtures/many-songs.ts";
import { SONGS, writeSongs } from "./fixtures/tag-plugin.ts";
import { expect, test } from "./fixtures/test.ts";
import { WORK_ROOT } from "./fixtures/work-root.ts";
import { FdashApp } from "./pages/fdash-app.ts";

/** A plugin's edits of files (ADR-0049) on a phone: the preview fits, and a tap decides about a file with two names. */
const MORE = "More actions";
const PLAN = "Tag three songs";
const change = (song: { readonly name: string }) => `Change /work/songs/${song.name}`;

const content = (name: string) => readFileSync(join(WORK_ROOT, "songs", name), "utf8");

test("the preview of edits is read and decided on a phone", async ({ page }) => {
  writeSongs();
  const app = new FdashApp(page);
  await app.openSingle();
  await app.single.goTo("/work/songs");
  await app.single.expectFolder("songs");
  await app.single.longPressRow(SONGS.plain.name);
  await app.single.action(MORE);
  await app.menus.choose(MORE, "Tag three songs");
  await app.plugins.expectDetails(PLAN, change(SONGS.pictured), [
    "Also takes bytes from /work/songs/cover.jpg",
  ]);
  await app.plugins.expectTicked(PLAN, { [change(SONGS.linked)]: false });
  await app.plugins.expectNoSidewaysScroll(PLAN);
  await app.plugins.untick(PLAN, change(SONGS.plain));
  await app.plugins.tick(PLAN, change(SONGS.linked));
  await app.plugins.runPlan(PLAN);
  await expect.poll(() => content(SONGS.linked.name) === SONGS.linked.after).toBe(true);
  await app.jobs.open();
  await app.jobs.expectStatus(PLAN, "Done");
  expect(content(SONGS.plain.name)).toBe(SONGS.plain.before);
  // The other name keeps the old content.
  expect(content("other name.song")).toBe(SONGS.linked.before);
});

test("the odd ones of 1,000 edited files are found on a phone", async ({ page }) => {
  const plan = "Tag many tunes";
  const wrong = `Change /work/tunes/${ODD_TUNES.wrongYear}`;
  writeManyTunes();
  const app = new FdashApp(page);
  await app.openSingle();
  await app.single.goTo("/work/tune-start");
  await app.single.expectFolder("tune-start");
  await app.single.longPressRow("start.tune");
  await app.single.action(MORE);
  await app.menus.choose(MORE, plan);
  await app.plugins.expectOperationCount(plan, 1000);
  await app.plugins.expectNoSidewaysScroll(plan);
  await app.plugins.showOnly(plan, "Unlike the others: 2", 2);
  await app.plugins.expectDetails(plan, wrong, ["Year: (none) → 1919"]);
  await app.plugins.expectNoSidewaysScroll(plan);
  await app.plugins.untick(plan, wrong);
  await app.plugins.cancelPlan(plan);
});
