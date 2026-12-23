import { type Download, expect, type Locator, type Page } from "@playwright/test";
import { ActionBarSettings } from "./action-bar-settings.ts";
import { AnyLayout } from "./any-layout.ts";
import { AppHeader } from "./app-header.ts";
import { BrowserHistory } from "./browser-history.ts";
import { ClipboardDrafts } from "./clipboard-drafts.ts";
import { CoreTraffic } from "./core-traffic.ts";
import { DialogFrame } from "./dialog-frame.ts";
import { ConflictDialog, FileActionDialog, UploadConflictDialog } from "./file-dialogs.ts";
import { FilePanel } from "./file-panel.ts";
import { FolderPicker } from "./folder-picker.ts";
import { waitFrames } from "./frames.ts";
import { JobsBar } from "./jobs-bar.ts";
import { JobsDrawer } from "./jobs-drawer.ts";
import { CommandMenus, PlacesList } from "./menus.ts";
import { ListMouse } from "./mouse.ts";
import { PageFit } from "./page-fit.ts";
import { PanelSplitter } from "./panel-splitter.ts";
import { PluginDialogs } from "./plugin-dialogs.ts";
import { SettingsDialog } from "./settings-dialog.ts";
import { ShortcutsDialog } from "./shortcuts-dialog.ts";
import { SingleLayout } from "./single-layout.ts";
import { StatusMessages } from "./status-messages.ts";
import { TabMoves } from "./tab-moves.ts";
import { TouchDrag } from "./touch-drag.ts";
import { ViewerTimeline } from "./viewer-timeline.ts";
import { Viewers } from "./viewers.ts";

/** What `expectColours` reads from the UI root (the e2e code has no DOM types). */
interface StyledElement {
  readonly ownerDocument: {
    readonly defaultView: { getComputedStyle(element: unknown): { readonly backgroundColor: string } } | null;
  };
}

/**
 * Entry point of the page object layer. Specs talk only to page objects; when the UI changes (even
 * its framework, as long as it stays a web UI) only this folder changes (docs/testing.md).
 */
export class FdashApp {
  readonly #page: Page;
  readonly left: FilePanel;
  readonly right: FilePanel;
  /** The header: the app menu at the logo (Upload, Settings) and the tabs, one row. */
  readonly header: AppHeader;
  readonly settings: SettingsDialog;
  readonly shortcuts: ShortcutsDialog;
  /** The "Action bar" settings page. */
  readonly actionBarSettings: ActionBarSettings;
  readonly jobs: JobsDrawer;
  /** The jobs bar: a chip per pending job, newest on the left, and All jobs. */
  readonly jobsBar: JobsBar;
  /** The app's message in the status line (`notice` is its live region). */
  readonly messages: StatusMessages;
  readonly fileDialog: FileActionDialog;
  readonly conflict: ConflictDialog;
  readonly uploadConflict: UploadConflictDialog;
  /** Clipboard drafts waiting with the jobs (cards, the jobs panel). */
  readonly clipboard: ClipboardDrafts;
  readonly picker: FolderPicker;
  readonly menus: CommandMenus;
  /** Dragging and moving tabs, and strips with more tabs than fit. */
  readonly tabMoves: TabMoves;
  /** The single layout (narrow windows, phones). */
  readonly single: SingleLayout;
  /** Drag and drop with a finger in the single layout, and its drop menu. */
  readonly touchDrag: TouchDrag;
  /** The rule that the page as a whole never scrolls or overflows. */
  readonly fit: PageFit;
  /** Actions done the same way in whichever layout is shown. */
  readonly any: AnyLayout;
  /** The page's traffic with the core, routed through the test. */
  readonly traffic: CoreTraffic;
  /** The browser's address, Back and Forward. */
  readonly history: BrowserHistory;
  /** The mouse's buttons in lists and tab strips. */
  readonly mouse: ListMouse;
  /** The splitter between the panels of the dual layout. */
  readonly splitter: PanelSplitter;
  /** A plugin's plan preview and a plugin task's report. */
  readonly plugins: PluginDialogs;
  /** Viewers of plugins and "Open with…". */
  readonly viewers: Viewers;
  /** How long opening a viewer takes, and the requests it waits for. */
  readonly viewerTimeline: ViewerTimeline;
  /** The title and actions of a dialog stay in view while its body scrolls. */
  readonly dialogFrame: DialogFrame;

  constructor(page: Page) {
    this.#page = page;
    this.left = new FilePanel(page, "Left");
    this.right = new FilePanel(page, "Right");
    this.header = new AppHeader(page);
    this.settings = new SettingsDialog(page);
    this.shortcuts = new ShortcutsDialog(page);
    this.actionBarSettings = new ActionBarSettings(page);
    this.jobs = new JobsDrawer(page);
    this.jobsBar = new JobsBar(page);
    this.messages = new StatusMessages(page);
    this.fileDialog = new FileActionDialog(page);
    this.conflict = new ConflictDialog(page);
    this.uploadConflict = new UploadConflictDialog(page);
    this.clipboard = new ClipboardDrafts(page, this.jobs);
    this.picker = new FolderPicker(page);
    this.menus = new CommandMenus(page);
    this.tabMoves = new TabMoves(page);
    this.single = new SingleLayout(page);
    this.touchDrag = new TouchDrag(page, this.single);
    this.fit = new PageFit(page);
    this.any = new AnyLayout(this.single, this.left, this.right, this.touchDrag);
    this.traffic = new CoreTraffic(page);
    this.history = new BrowserHistory(page);
    this.mouse = new ListMouse(page);
    this.splitter = new PanelSplitter(page);
    this.plugins = new PluginDialogs(page);
    this.viewers = new Viewers(page);
    this.viewerTimeline = new ViewerTimeline(page);
    this.dialogFrame = new DialogFrame(page);
  }

  /**
   * Stops the page's clock (after {@link open}): its timers fire only when {@link passTime} moves
   * it on, so a test can look at the moments between them. The clock is the test's from the start
   * (`e2e/fixtures/still-page.ts`); until stopped, it runs as usual.
   */
  async stopTime(): Promise<void> {
    const now = Number(await this.#page.evaluate("Date.now()"));
    // A moment ahead: the clock runs on while this call travels, and cannot be set back.
    await this.#page.clock.pauseAt(now + 1000);
  }

  /** Lets the page's clock run on by itself again after {@link stopTime}. */
  async runTime(): Promise<void> {
    await this.#page.clock.resume();
  }

  /** Moves the page's clock on by `ms` milliseconds, firing the timers due. */
  async passTime(ms: number): Promise<void> {
    await this.#page.clock.runFor(ms);
  }

  /**
   * Turns animations back on (the suite runs with reduced motion and none,
   * `e2e/fixtures/still-page.ts`) for a test that checks an animation's course.
   */
  async allowMotion(): Promise<void> {
    await this.#page.emulateMedia({ reducedMotion: "no-preference" });
  }

  async open(path = "/"): Promise<void> {
    await this.#page.goto(path);
    // The list, or a question a job asks at once (a modal dialog hides the list from roles).
    await expect(this.left.list.or(this.#page.getByRole("dialog"))).not.toHaveCount(0);
  }

  /** Loads the page again (as after closing and opening the app) and waits for its list. */
  async reload(): Promise<void> {
    await this.#page.reload();
    await (await this.activeList()).waitFor();
  }

  /** Opens the app in the single layout (a phone, or a narrow window). */
  async openSingle(path = "/"): Promise<void> {
    await this.#page.goto(path);
    await this.single.list.waitFor();
  }

  /** Lets the page write to and read from the system clipboard. */
  async allowClipboard(): Promise<void> {
    await this.#page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  }

  /** The text on the system clipboard (after {@link allowClipboard}). */
  async expectClipboardText(text: string): Promise<void> {
    await expect.poll(() => this.#page.evaluate("navigator.clipboard.readText()")).toBe(text);
  }

  /** Goes back in the browser's history (the system back gesture of a phone). */
  async goBack(): Promise<void> {
    await this.#page.goBack({ waitUntil: "commit" });
  }

  /** The page left the app (history went back past it). */
  async expectLeftApp(): Promise<void> {
    await expect(this.#page).toHaveURL("about:blank");
  }

  /** The page still shows the app at its own address. */
  async expectInApp(): Promise<void> {
    await expect(this.#page).not.toHaveURL("about:blank");
    await expect(this.shell).toBeVisible();
  }

  /**
   * The text on the clipboard (needs the `clipboard-read` permission). Chromium on Windows turns its
   * line ends into CR LF; they come back as LF.
   */
  async clipboardText(): Promise<string> {
    const text = await this.#page.evaluate<string>("navigator.clipboard.readText()");
    return text.replaceAll("\r\n", "\n");
  }

  /** Records haptic feedback (`navigator.vibrate`) from the next page load on. */
  async recordVibrations(): Promise<void> {
    await this.#page.addInitScript(`
      window.__fdashVibrations = 0;
      navigator.vibrate = () => { window.__fdashVibrations += 1; return true; };
    `);
  }

  /** Waits until the page gave haptic feedback `count` times so far. */
  async expectVibrations(count: number): Promise<void> {
    await expect.poll(() => this.#page.evaluate("window.__fdashVibrations")).toBe(count);
  }

  /** The window's width in CSS pixels. */
  viewportWidth(): number {
    return this.#page.viewportSize()?.width ?? 0;
  }

  /**
   * Stands in for the phone's on-screen keyboard: the page keeps only the part of its height above
   * the keyboard, as `interactive-widget=resizes-content` makes the browser do.
   */
  async showKeyboard(keyboardHeight = 340): Promise<void> {
    const size = this.#page.viewportSize() ?? { width: 412, height: 915 };
    await this.#page.setViewportSize({ width: size.width, height: size.height - keyboardHeight });
  }

  /**
   * Leaves little height: the on-screen keyboard on a phone (single layout), a 420 px high window
   * on the desktop.
   */
  async lowerWindow(): Promise<void> {
    if (await this.isSingle()) await this.showKeyboard();
    else await this.resizeTo(this.viewportWidth(), 420);
  }

  /** Changes the window's width; the height stays unless given. */
  async resizeTo(width: number, height = this.#page.viewportSize()?.height ?? 800): Promise<void> {
    await this.#page.setViewportSize({ width, height });
    // The layout follows the shell's size from a resize observer: let it run and render.
    await waitFrames(this.#page, 3);
  }

  /** The app never scrolls or overflows as a whole (see {@link PageFit}). */
  async expectNoPageOverflow(): Promise<void> {
    await this.fit.expectNoPageOverflow();
  }

  /** Whether the single layout is shown (a phone, or a narrow window). */
  async isSingle(): Promise<boolean> {
    return this.single.strip.isVisible();
  }

  /** Shows `path` in the active tab of whichever layout is shown, and focuses its list. */
  async showFolder(path: string, folder: string): Promise<void> {
    if (await this.isSingle()) {
      await this.single.goTo(path);
      await this.single.expectFolder(folder);
      await this.single.list.focus();
    } else {
      await this.left.goTo(path);
      await this.left.expectFolder(folder);
      await this.left.list.focus();
    }
  }

  /** The list of the shown (single layout) or left (dual layout) panel. */
  async activeList(): Promise<Locator> {
    return (await this.isSingle()) ? this.single.list : this.left.list;
  }

  /** A dialog by its title, for checks that hold for every dialog. */
  dialog(title: string): Locator {
    return this.#page
      .getByRole("dialog", { name: title, exact: true })
      .or(this.#page.getByRole("alertdialog", { name: title, exact: true }));
  }

  /** Waits until the active list shows an entry `name`. */
  async expectEntry(name: string): Promise<void> {
    await expect((await this.activeList()).getByRole("option", { name, exact: true })).toBeVisible();
  }

  /**
   * The places view (roots and what modules add) opened with its key (Alt+B): a dialog in the dual
   * layout; on a phone the drawer that slides in from the left (owner decision 2026-12-22).
   */
  async openPlaces(): Promise<PlacesList> {
    await this.press("Alt+B");
    return this.expectPlaces();
  }

  /** The places view, once something opened it. */
  async expectPlaces(): Promise<PlacesList> {
    const dialog = this.#page.getByRole("dialog", { name: "Bookmarks" });
    if (!(await this.isSingle())) {
      await expect(dialog).toBeVisible();
      return new PlacesList(dialog);
    }
    await this.single.places.expectOpen(true);
    return this.single.places.list;
  }

  /** The application shell, identified by its main heading. */
  get shell(): Locator {
    return this.#page.getByRole("heading", { name: "fdash", level: 1 });
  }

  /**
   * The app's message in the status line (settings saved, a job that ended, ...; owner decision
   * 2026-12-21): an info for 5 s, an error until the user acts on it.
   */
  get notice(): Locator {
    return this.messages.region;
  }

  /** Uploads files into the active panel's folder through the app menu's Upload and the file chooser. */
  async upload(files: readonly { readonly name: string; readonly content: string }[]): Promise<void> {
    const chooser = this.#page.waitForEvent("filechooser");
    await this.header.choose("Upload");
    await (await chooser).setFiles(
      files.map(({ name, content }) => ({ name, mimeType: "text/plain", buffer: Buffer.from(content) })),
    );
  }

  /**
   * Uploads files from the disk (absolute paths) through the app menu's Upload and the file
   * chooser, for files too large to pass as a buffer.
   */
  async uploadFromDisk(paths: readonly string[]): Promise<void> {
    const chooser = this.#page.waitForEvent("filechooser");
    await this.header.choose("Upload");
    await (await chooser).setFiles([...paths]);
  }

  /** The button of the notice offering a reload to a newer build. */
  get reloadButton(): Locator {
    return this.#page.getByRole("button", { name: "Reload", exact: true });
  }

  /** Rendered heights in CSS pixels of the viewport, the left panel and the function-key bar. */
  async layoutHeights(): Promise<{ viewport: number; panel: number; functionKeys: number }> {
    const height = async (locator: Locator): Promise<number> => (await locator.boundingBox())?.height ?? 0;
    return {
      viewport: this.#page.viewportSize()?.height ?? 0,
      panel: await height(this.left.region),
      functionKeys: await height(this.#page.getByRole("toolbar", { name: "Function keys" })),
    };
  }

  /** A button of the function-key bar, by its label ("Copy", "View", ...). */
  functionKey(label: string): Locator {
    return this.#page
      .getByRole("toolbar", { name: "Function keys" })
      .getByRole("button", { name: new RegExp(`\\b${label}$`) });
  }

  /** Presses keys in order, e.g. `press("ArrowDown", "Enter")`. */
  async press(...keys: string[]): Promise<void> {
    for (const key of keys) await this.#page.keyboard.press(key);
  }

  /**
   * Puts the active list's cursor on its first entry with the keyboard: Home goes to the parent
   * row, which is first in every folder, so one row down from there.
   */
  async cursorToFirstEntry(): Promise<void> {
    await this.press("Home", "ArrowDown");
  }

  async type(text: string): Promise<void> {
    await this.#page.keyboard.type(text);
  }

  /**
   * Presses `key` and reports whether the page kept it from the browser (`preventDefault`), so a
   * spec can prove that F3, F5, F7 and Ctrl+D never reach their browser defaults. The probe listens
   * last, on `window` in the bubble phase, after the app's own listener; it skips the presses of
   * the modifiers alone (`Control` before `d`).
   */
  async pressIsKeptFromBrowser(key: string): Promise<boolean> {
    await this.#page.evaluate(
      `window.__fdashKept = null; window.addEventListener("keydown", function probe(event) { if (["Control", "Shift", "Alt", "Meta"].includes(event.key)) return; window.__fdashKept = event.defaultPrevented; window.removeEventListener("keydown", probe); });`,
    );
    await this.#page.keyboard.press(key);
    return (await this.#page.evaluate("window.__fdashKept")) === true;
  }

  /** Counts the downloads the page starts from now on (tap and Enter never download silently). */
  countDownloads(): () => number {
    let count = 0;
    this.#page.on("download", () => {
      count += 1;
    });
    return () => count;
  }

  /** Runs `action` and returns the download it starts. */
  async download(action: () => Promise<void>): Promise<Download> {
    const download = this.#page.waitForEvent("download");
    await action();
    return download;
  }

  /** The UI root: it carries the theme and input attributes and has no role (docs/testing.md). */
  get #uiRoot(): Locator {
    return this.#page.getByTestId("ui-root");
  }

  /** The theme the page applies (`system`, `light` or `dark`). */
  async expectTheme(theme: "system" | "light" | "dark"): Promise<void> {
    // UiRoot sets `data-theme` unless the theme follows the system.
    await expect.poll(async () => (await this.#uiRoot.getAttribute("data-theme")) ?? "system").toBe(theme);
    if (theme !== "system") await this.expectColours(theme);
  }

  /**
   * The app is drawn in the light or the dark colours: the root's background is light or dark
   * (relative luminance of its computed colour), whatever the system's scheme is.
   */
  async expectColours(scheme: "light" | "dark"): Promise<void> {
    await expect
      .poll(() =>
        this.#uiRoot.evaluate((element: StyledElement) => {
          const view = element.ownerDocument.defaultView;
          const colour = view === null ? "" : view.getComputedStyle(element).backgroundColor;
          const [r = 0, g = 0, b = 0] = colour.match(/\d+(\.\d+)?/g)?.map(Number) ?? [];
          const linear = (c: number) => {
            const s = c / 255;
            return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
          };
          return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b) < 0.2 ? "dark" : "light";
        }),
      )
      .toBe(scheme);
  }

  /** Focus is back on the logo that opened the app menu (where it was before the dialog opened). */
  async expectSettingsOpenerFocused(): Promise<void> {
    await this.header.expectLogoFocused();
  }

  /** Opens the settings from the app menu at the logo. */
  async openSettings(): Promise<void> {
    await this.header.choose("Settings");
  }
}
