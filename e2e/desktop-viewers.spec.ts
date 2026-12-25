import { expect, test } from "./fixtures/test.ts";
import { patchSettings, writeViewerFiles } from "./fixtures/work-root.ts";
import { FdashApp } from "./pages/fdash-app.ts";
import { pressWithoutCode } from "./pages/press-without-code.ts";

/**
 * Viewers with a keyboard and a mouse (M5 L5, brief 8.7): F3 opens a file in its default viewer, a
 * plugin page in a sandboxed frame; the built-in text viewer reads large files in parts and shows
 * text that is not UTF-8 or binary without failing; "Open with…" chooses among the viewers of a
 * file and can remember the choice. The installed `e2e-logs` plugin is a second viewer of `.log`.
 */
const FILE_MENU = "File actions";

async function openTexts(app: FdashApp): Promise<void> {
  writeViewerFiles();
  await app.open();
  await app.left.goTo("/work/texts");
  await app.left.expectFolder("texts");
}

test("F3 shows a text file in the text viewer; Escape in the page closes it", async ({ page }) => {
  const app = new FdashApp(page);
  await openTexts(app);
  await app.left.cursorTo("hello.txt");
  await app.left.list.press("F3");
  await app.viewers.expectOpen("hello.txt", "Text viewer");
  await expect(app.viewers.textOf("hello.txt")).toHaveText("Hello from fdash\nčeština, 日本語\n");
  await expect(app.viewers.statusOf("hello.txt")).toHaveText(/UTF-8$/);
  // The page runs sandboxed: an opaque origin, no access to fdash's page or cookies.
  expect(await app.viewers.sandboxProbe("hello.txt", "Text viewer")).toEqual(["blocked", "blocked", "null"]);
  await app.viewers.pressInPage("hello.txt", "Text viewer", "Escape");
  await app.viewers.expectClosed("hello.txt");
  await app.left.expectCursor("hello.txt");
  await expect(app.left.list).toBeFocused();
});

// The viewer is no modal dialog (ADR-0038): the app's keys must not act on what lies behind it.
test("with the focus in the viewer's header only the viewer's keys run", async ({ page }) => {
  const app = new FdashApp(page);
  await openTexts(app);
  await app.left.cursorTo("hello.txt");
  await app.left.list.press("F3");
  await app.viewers.expectOpen("hello.txt", "Text viewer");
  await app.viewers.pressInHeader("hello.txt", "F8");
  await app.viewers.pressInHeader("hello.txt", "F7");
  // Neither asked anything; Escape is the viewer's own key and closes it.
  await app.viewers.expectNothingAsked();
  await app.viewers.pressInHeader("hello.txt", "Escape");
  await app.viewers.expectClosed("hello.txt");
  await app.left.expectCursor("hello.txt");
  await expect(app.left.list).toBeFocused();
});

test("files dropped on the open viewer are not uploaded into the folder behind it", async ({ page }) => {
  const app = new FdashApp(page);
  await openTexts(app);
  await app.left.cursorTo("hello.txt");
  await app.left.list.press("F3");
  await app.viewers.expectOpen("hello.txt", "Text viewer");
  await app.left.dropFiles(app.viewers.shown, [{ name: "stray.txt", content: "stray" }]);
  await app.left.dropFiles(app.viewers.header("hello.txt"), [{ name: "stray.txt", content: "stray" }]);
  await app.viewers.close("hello.txt");
  // An upload sent after them has arrived: the others would have been there before it.
  await app.left.dropFiles(app.left.list, [{ name: "wanted.txt", content: "wanted" }]);
  await expect(app.left.row("wanted.txt")).toBeVisible();
  await expect(app.left.row("stray.txt")).toHaveCount(0);
});

// The window made narrow gets the other layout, a composition of its own; the page must not notice.
test("the viewer's page stays loaded when the layout changes under it", async ({ page }) => {
  const app = new FdashApp(page);
  await openTexts(app);
  await app.left.cursorTo("hello.txt");
  await app.left.list.press("F3");
  await app.viewers.expectOpen("hello.txt", "Text viewer");
  await expect(app.viewers.textOf("hello.txt")).toContainText("Hello from fdash");
  await app.viewers.markPage();
  await page.setViewportSize({ width: 420, height: 800 });
  await app.viewers.expectPageFills(420);
  await app.viewers.expectSamePage();
});

test("the viewer page gets fdash's theme and follows a theme change made while it is open", async ({
  page,
  request,
}) => {
  const app = new FdashApp(page);
  await page.emulateMedia({ colorScheme: "light" });
  await openTexts(app);
  await app.left.cursorTo("hello.txt");
  await app.left.list.press("F3");
  await app.viewers.expectOpen("hello.txt", "Text viewer");
  const light = await app.viewers.expectThemeFollowed("hello.txt", "Text viewer", "--fd-surface");
  await app.viewers.expectThemeFollowed("hello.txt", "Text viewer", "--fd-font-sans");
  // Another device switches to the dark theme; the open page is recoloured without reopening.
  await patchSettings(request, { theme: "dark" });
  await app.expectColours("dark");
  const dark = await app.viewers.expectThemeFollowed("hello.txt", "Text viewer", "--fd-surface");
  expect(dark).not.toBe(light);
  await app.viewers.close("hello.txt");
});

// The theme travels in the page's URL and the SDK's head script applies it before the first paint
// (m6-plan item 17): with the page's own script held back, it never connected, yet it is styled.
test("the viewer page has fdash's theme from its first paint, before it connects", async ({ page }) => {
  const app = new FdashApp(page);
  await page.emulateMedia({ colorScheme: "dark" });
  await openTexts(app);
  const scripts = await app.viewers.holdPageScripts();
  await app.left.cursorTo("hello.txt");
  await app.left.list.press("F3");
  await app.viewers.expectOpen("hello.txt", "Text viewer");
  await expect(app.viewers.statusOf("hello.txt")).toHaveText("Reading…");
  const before = await app.viewers.themeToken("hello.txt", "Text viewer", "--fd-surface");
  expect(before.page).not.toBe("");
  expect(before.page).toBe(before.app);
  await scripts.release();
  await expect(app.viewers.textOf("hello.txt")).toHaveText("Hello from fdash\nčeština, 日本語\n");
});

// A read that fails (the server restarted, the connection dropped) offers Retry instead of
// "Reading…" forever (m6-plan item 16).
test("a failed read offers Retry, which reads the file once the server answers again", async ({ page }) => {
  const app = new FdashApp(page);
  await openTexts(app);
  const offline = await app.traffic.dropContentReads();
  await app.left.cursorTo("hello.txt");
  await app.left.list.press("F3");
  await expect(app.viewers.noteOf("hello.txt")).toHaveText(/^The file could not be read/);
  await expect(app.viewers.statusOf("hello.txt")).toHaveText("Not read");
  await offline.restore();
  await app.viewers.retryOf("hello.txt").click();
  await expect(app.viewers.textOf("hello.txt")).toHaveText("Hello from fdash\nčeština, 日本語\n");
  await expect(app.viewers.retryOf("hello.txt")).toBeHidden();
  await expect(app.viewers.noteOf("hello.txt")).toBeHidden();
});

test("reads a large file in parts as it scrolls", async ({ page }) => {
  const app = new FdashApp(page);
  await openTexts(app);
  await app.left.cursorTo("large.txt");
  await app.left.list.press("F3");
  await expect(app.viewers.textOf("large.txt")).toContainText("Line 00001 of the large file");
  await expect(app.viewers.statusOf("large.txt")).toHaveText(/^256 KiB of 566\.4 KiB read/);
  await expect(app.viewers.textOf("large.txt")).not.toContainText("Line 20000");
  await app.viewers.scrollUntilShown("large.txt", "Line 20000 of the large file");
  await expect(app.viewers.statusOf("large.txt")).toHaveText("566.4 KiB · UTF-8");
  await app.viewers.close("large.txt");
});

test("shows text that is not UTF-8 as Windows-1252 and a binary file as text", async ({ page }) => {
  const app = new FdashApp(page);
  await openTexts(app);
  await app.left.cursorTo("latin1.txt");
  await app.left.list.press("F3");
  await expect(app.viewers.textOf("latin1.txt")).toHaveText("café €\n");
  await expect(app.viewers.noteOf("latin1.txt")).toHaveText(
    "This file is not valid UTF-8: shown as Windows-1252.",
  );
  await app.viewers.close("latin1.txt");
  await app.left.cursorTo("binary.txt");
  await app.left.list.press("F3");
  await expect(app.viewers.textOf("binary.txt")).toHaveText("␡ELF␀␁␂ÿ");
  await expect(app.viewers.noteOf("binary.txt")).toHaveText(/binary file/);
});

test("Open with lists every viewer of a file; Always use makes the choice the default", async ({ page }) => {
  const app = new FdashApp(page);
  await openTexts(app);
  // Two viewers open .log by extension: the installed one is the default.
  await app.left.cursorTo("app.log");
  await app.left.list.press("F3");
  await app.viewers.expectOpen("app.log", "Log viewer");
  await app.viewers.expectLogPage("app.log", "Log: app.log", "2026-12-21 started");
  // The open viewer switches to another one.
  await app.viewers.switchViewer("app.log");
  await app.viewers.expectChoices("app.log", ["Log viewer", "Text viewer", "Download"]);
  await app.viewers.choose("app.log", "Text viewer");
  await app.viewers.expectOpen("app.log", "Text viewer");
  await app.viewers.close("app.log");

  await app.left.list.press("Shift+F10");
  await app.menus.choose(FILE_MENU, "Open with…");
  await app.viewers.choose("app.log", "Text viewer", ".log");
  await app.viewers.expectOpen("app.log", "Text viewer");
  await app.viewers.close("app.log");
  await expect(app.notice).toHaveText("Text viewer now opens .log files");
  await app.left.list.press("F3");
  await app.viewers.expectOpen("app.log", "Text viewer");
});

test("View and Open with are offered only for a file a viewer opens", async ({ page }) => {
  const app = new FdashApp(page);
  await openTexts(app);
  await app.left.goTo("/work");
  await app.left.cursorTo("texts");
  await app.left.list.press("Shift+F10");
  await app.menus.expectDisabled(FILE_MENU, "View");
  await app.menus.expectDisabled(FILE_MENU, "Open with…");
});

test("Enter opens a file in its default viewer; a file no viewer opens asks, offering Download", async ({
  page,
}) => {
  const app = new FdashApp(page);
  await openTexts(app);
  const downloads = app.countDownloads();
  await app.left.cursorTo("hello.txt");
  await app.left.list.press("Enter");
  await app.viewers.expectOpen("hello.txt", "Text viewer");
  await app.viewers.pressInPage("hello.txt", "Text viewer", "Escape");
  await app.viewers.expectClosed("hello.txt");
  // Keys without a `code` (macro keys) work in the list and inside the viewer's page alike.
  await pressWithoutCode(page, "Enter");
  await app.viewers.expectOpen("hello.txt", "Text viewer");
  await app.viewers.expectPageFocused("hello.txt", "Text viewer");
  await pressWithoutCode(page, "Escape");
  await app.viewers.expectClosed("hello.txt");
  // A double-click opens the same way.
  await app.left.openWithDoubleClick("app.log");
  await app.viewers.expectOpen("app.log", "Log viewer");
  await app.viewers.close("app.log");

  await app.left.cursorTo("data.bin");
  await app.left.list.press("Enter");
  await app.viewers.expectChoices("data.bin", ["Download"]);
  expect(downloads()).toBe(0);
  const file = await app.download(() => app.viewers.download("data.bin"));
  expect(file.suggestedFilename()).toBe("data.bin");
  await expect(app.viewers.openWith("data.bin")).toBeHidden();
});
