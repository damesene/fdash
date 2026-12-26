import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "./fixtures/test.ts";
import { WORK_ROOT } from "./fixtures/work-root.ts";
import { FdashApp } from "./pages/fdash-app.ts";
import { waitFrames } from "./pages/frames.ts";
import { InlineRenameEditor } from "./pages/inline-rename.ts";
import { WindowFocus } from "./pages/window-focus.ts";

/**
 * Coming back to fdash from another window loads the folders shown again (owner's wish
 * 2026-12-24): what other programs changed meanwhile shows up, and nothing else moves.
 */

const SRC = join(WORK_ROOT, "src");

async function openSrc(page: import("@playwright/test").Page) {
  const app = new FdashApp(page);
  await app.open();
  await app.left.goTo("/work/src");
  await app.left.expectFolder("src");
  await expect(app.left.rows).toHaveCount(3);
  return { app, focus: new WindowFocus(page) };
}

test("a file another program added shows up on return; cursor and marks stay", async ({ page }) => {
  const { app, focus } = await openSrc(page);
  await app.left.click("a.txt", ["Control"]);
  await app.left.click("b.txt", ["Control"]);
  await app.left.expectSelected(["a.txt", "b.txt"]);
  await app.left.expectCursor("b.txt");
  await focus.lose();
  writeFileSync(join(SRC, "aa-new.txt"), "from another program");
  await focus.regain();
  await expect(app.left.row("aa-new.txt")).toBeVisible();
  await app.left.expectSelected(["a.txt", "b.txt"]);
  await app.left.expectCursor("b.txt");
});

test("the list stays where it was scrolled to", async ({ page }) => {
  mkdirSync(join(WORK_ROOT, "long"));
  for (let index = 100; index < 400; index += 1) writeFileSync(join(WORK_ROOT, "long", `${index}.txt`), "");
  const { app, focus } = await openSrc(page);
  await app.left.goTo("/work/long");
  await expect(app.left.status).toContainText("300");
  // The cursor stays at the top, out of sight.
  await app.mouse.wheelOver(app.left.row("103.txt"), 3000);
  await expect(app.left.row("103.txt")).toBeHidden();
  const shown = (await app.left.rowNames())[10] ?? "";
  const before = await app.left.rowBox(shown);
  await focus.lose();
  writeFileSync(join(WORK_ROOT, "long", "999.txt"), "");
  await focus.regain();
  await expect(app.left.status).toContainText("301");
  expect(await app.left.rowBox(shown)).toEqual(before);
});

test("a name being edited keeps its field and the typed text", async ({ page }) => {
  const { app, focus } = await openSrc(page);
  const editor = new InlineRenameEditor(app.left);
  await app.left.click("b.txt");
  await app.press("F2");
  await editor.fill("b.txt", "half typed");
  await focus.lose();
  writeFileSync(join(SRC, "aa-new.txt"), "");
  await focus.regain();
  await expect(app.left.row("aa-new.txt")).toBeVisible();
  await expect(editor.field("b.txt")).toHaveValue("half typed");
  await expect(editor.field("b.txt")).toBeFocused();
});

test("the focus coming back from a viewer's page loads nothing", async ({ page }) => {
  const { app, focus } = await openSrc(page);
  await app.left.cursorTo("a.txt");
  await app.left.list.press("F3");
  // The browser itself moves the focus into the frame and back (nothing simulated here).
  await app.viewers.expectOpen("a.txt", "Text viewer");
  await expect(app.viewers.textOf("a.txt")).toHaveText("A");
  await app.viewers.expectPageFocused("a.txt", "Text viewer");
  const listings = await app.traffic.countRequests("/fs/list/parts");
  rmSync(join(SRC, "c.txt"));
  await app.viewers.pressInPage("a.txt", "Text viewer", "Escape");
  await app.viewers.expectClosed("a.txt");
  await expect(app.left.list).toBeFocused();
  await waitFrames(page, 3);
  expect(listings.count()).toBe(0);
  // The same page does reload when the window was left.
  await focus.lose();
  await focus.regain();
  await expect(app.left.row("c.txt")).toBeHidden();
  expect(listings.count()).toBeGreaterThan(0);
});
