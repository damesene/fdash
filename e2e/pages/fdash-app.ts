import {
  type Download,
  expect,
  type Locator,
  type Page,
  type Route,
  type WebSocketRoute,
} from "@playwright/test";
import { ClipboardBar } from "./clipboard-bar.ts";
import { ConflictDialog, FileActionDialog, UploadConflictDialog } from "./file-dialogs.ts";
import { FilePanel } from "./file-panel.ts";
import { FolderPicker } from "./folder-picker.ts";
import { JobsDrawer } from "./jobs-drawer.ts";
import { BookmarksList, CommandMenus, TabSetDialog } from "./menus.ts";
import { SettingsDialog } from "./settings-dialog.ts";
import { SingleLayout } from "./single-layout.ts";

/** Control over the live event connection of a page (see `FdashApp.interceptLiveEvents`). */
export interface LiveEvents {
  readonly hold: () => void;
  readonly drop: () => Promise<void>;
  readonly restore: () => void;
  readonly expectReconnectAttempt: () => Promise<void>;
}

/** Requests to the core held by a test (see `FdashApp.holdRequests`). */
export interface HeldRequests {
  /** Waits until the page sent at least one request that is now held. */
  readonly expectHeld: () => Promise<void>;
  /** Stops holding: held requests go on to the core (one the page gave up on is dropped). */
  readonly release: () => Promise<void>;
}

/**
 * Entry point of the page object layer. Specs talk only to page objects; when the UI changes (even
 * its framework, as long as it stays a web UI) only this folder changes (docs/testing.md).
 */
interface PageMeasure {
  readonly scrollWidth: number;
  readonly clientWidth: number;
  readonly scrollHeight: number;
  readonly clientHeight: number;
  readonly scrolled: readonly number[];
  readonly dialog: { left: number; top: number; right: number; bottom: number } | null;
  readonly viewport: { width: number; height: number };
}

export class FdashApp {
  readonly #page: Page;
  readonly left: FilePanel;
  readonly right: FilePanel;
  readonly settings: SettingsDialog;
  readonly jobs: JobsDrawer;
  readonly fileDialog: FileActionDialog;
  readonly conflict: ConflictDialog;
  readonly uploadConflict: UploadConflictDialog;
  readonly clipboard: ClipboardBar;
  readonly picker: FolderPicker;
  readonly menus: CommandMenus;
  readonly tabSetDialog: TabSetDialog;
  /** The single layout (narrow windows, phones). */
  readonly single: SingleLayout;

  constructor(page: Page) {
    this.#page = page;
    this.left = new FilePanel(page, "Left");
    this.right = new FilePanel(page, "Right");
    this.settings = new SettingsDialog(page);
    this.jobs = new JobsDrawer(page);
    this.fileDialog = new FileActionDialog(page);
    this.conflict = new ConflictDialog(page);
    this.uploadConflict = new UploadConflictDialog(page);
    this.clipboard = new ClipboardBar(page);
    this.picker = new FolderPicker(page);
    this.menus = new CommandMenus(page);
    this.tabSetDialog = new TabSetDialog(page);
    this.single = new SingleLayout(page);
  }

  async open(path = "/"): Promise<void> {
    await this.#page.goto(path);
    await this.left.list.waitFor();
  }

  /** Opens the app in the single layout (a phone, or a narrow window). */
  async openSingle(path = "/"): Promise<void> {
    await this.#page.goto(path);
    await this.single.list.waitFor();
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

  /** Changes the window's width (the height stays). */
  async resizeTo(width: number): Promise<void> {
    const height = this.#page.viewportSize()?.height ?? 800;
    await this.#page.setViewportSize({ width, height });
  }

  /**
   * The app never scrolls or overflows as a whole (owner requirement, docs/testing.md): the
   * document is no wider or taller than the viewport, trying to scroll the page leaves it where it
   * is, and an open dialog fits the viewport.
   */
  async expectNoPageOverflow(): Promise<void> {
    const measure = () =>
      this.#page.evaluate<PageMeasure>(`(() => {
        const root = document.documentElement;
        window.scrollTo(10000, 10000);
        document.body.scrollTo(10000, 10000);
        const dialog = document.querySelector("dialog[open]")?.getBoundingClientRect();
        return {
          scrollWidth: root.scrollWidth,
          clientWidth: root.clientWidth,
          scrollHeight: root.scrollHeight,
          clientHeight: root.clientHeight,
          scrolled: [window.scrollX, window.scrollY, document.body.scrollLeft, document.body.scrollTop],
          dialog: dialog === undefined ? null : { left: dialog.left, top: dialog.top, right: dialog.right, bottom: dialog.bottom },
          viewport: { width: window.innerWidth, height: window.innerHeight },
        };
      })()`);
    const size = await measure();
    expect(size.scrollWidth, "document width").toBeLessThanOrEqual(size.clientWidth);
    expect(size.scrollHeight, "document height").toBeLessThanOrEqual(size.clientHeight);
    expect(size.clientWidth, "layout viewport width").toBeLessThanOrEqual(size.viewport.width);
    expect(size.scrolled, "page scroll").toEqual([0, 0, 0, 0]);
    if (size.dialog !== null) {
      expect(size.dialog.left, "dialog left").toBeGreaterThanOrEqual(0);
      expect(size.dialog.top, "dialog top").toBeGreaterThanOrEqual(0);
      expect(size.dialog.right, "dialog right").toBeLessThanOrEqual(size.viewport.width);
      expect(size.dialog.bottom, "dialog bottom").toBeLessThanOrEqual(size.viewport.height);
    }
    // A wheel over the app scrolls at most an inner area, never the page.
    await this.#page.mouse.wheel(400, 400);
    await expect.poll(() => this.#page.evaluate("[window.scrollX, window.scrollY]")).toEqual([0, 0]);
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

  /** The roots, bookmarks and tab sets dialog of the header. */
  async openBookmarks(): Promise<BookmarksList> {
    await this.#page.getByRole("banner").getByRole("button", { name: "Bookmarks" }).click();
    return new BookmarksList(this.#page.getByRole("dialog", { name: "Bookmarks" }));
  }

  /** The application shell, identified by its main heading. */
  get shell(): Locator {
    return this.#page.getByRole("heading", { name: "fdash", level: 1 });
  }

  /** Short notices of the app (settings saved, a job that ended, ...). */
  get notice(): Locator {
    return this.#page.getByRole("banner").getByRole("status");
  }

  get uploadButton(): Locator {
    return this.#page.getByRole("banner").getByRole("button", { name: "Upload" });
  }

  /** Uploads files into the active panel's folder through the Upload button and the file chooser. */
  async upload(files: readonly { readonly name: string; readonly content: string }[]): Promise<void> {
    const chooser = this.#page.waitForEvent("filechooser");
    await this.uploadButton.click();
    await (await chooser).setFiles(
      files.map(({ name, content }) => ({ name, mimeType: "text/plain", buffer: Buffer.from(content) })),
    );
  }

  /**
   * Routes the live event WebSocket through the test (call before {@link open}). `hold` stops
   * passing the core's events to the page (the page misses them, the connection stays up);
   * `drop` closes the page's connection and refuses new ones until `restore`;
   * `expectReconnectAttempt` waits until the page tried to connect again meanwhile.
   */
  async interceptLiveEvents(): Promise<LiveEvents> {
    let held = false;
    let dropped = false;
    let refused = 0;
    const open = new Set<WebSocketRoute>();
    await this.#page.routeWebSocket(/\/api\/v1\/events$/, (socket) => {
      if (dropped) {
        refused += 1;
        void socket.close({ code: 1011, reason: "dropped by test" });
        return;
      }
      open.add(socket);
      const server = socket.connectToServer();
      socket.onMessage((message) => server.send(message));
      server.onMessage((message) => {
        if (!held) socket.send(message);
      });
      socket.onClose(() => {
        open.delete(socket);
        void server.close();
      });
      server.onClose(() => {
        open.delete(socket);
        void socket.close();
      });
    });
    return {
      hold: () => {
        held = true;
      },
      drop: async () => {
        dropped = true;
        refused = 0;
        for (const socket of [...open]) await socket.close({ code: 1011, reason: "dropped by test" });
      },
      restore: () => {
        dropped = false;
      },
      expectReconnectAttempt: async () => {
        await expect.poll(() => refused, { timeout: 10_000 }).toBeGreaterThan(0);
      },
    };
  }

  /**
   * Holds the page's requests to the core API path `path` (for example `/plans/transfer`): they
   * get no answer, like a stuck proxy or a hung mount, until `release`.
   */
  async holdRequests(path: string): Promise<HeldRequests> {
    const held: Route[] = [];
    const matches = (url: URL) => url.pathname === `/api/v1${path}`;
    const hold = (route: Route) => {
      held.push(route);
    };
    await this.#page.route(matches, hold);
    return {
      expectHeld: async () => {
        await expect.poll(() => held.length).toBeGreaterThan(0);
      },
      release: async () => {
        await this.#page.unroute(matches, hold);
        // A request the page aborted meanwhile cannot go on any more.
        for (const route of held.splice(0)) await route.continue().catch(() => undefined);
      },
    };
  }

  /**
   * Answers the page's requests to the core API path `path` with an fdash error `code` whose
   * server text the page must never show (call before {@link open}).
   */
  async failRequests(path: string, code: string): Promise<void> {
    await this.#page.route(
      (url) => url.pathname === `/api/v1${path}`,
      (route) =>
        route.fulfill({
          status: 500,
          contentType: "application/json",
          body: JSON.stringify({ error: { code, message: "Server text that is never shown" } }),
        }),
    );
  }

  /**
   * Makes every core response report a newer server build than the page's, so the page offers a
   * reload (call before {@link open}).
   */
  async reportNewerServerBuild(): Promise<void> {
    await this.#page.route(
      (url) => url.pathname.startsWith("/api/v1/"),
      async (route) => {
        const response = await route.fetch();
        await route.fulfill({ response, headers: { ...response.headers(), "x-fdash-build": "newer-build" } });
      },
    );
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

  async type(text: string): Promise<void> {
    await this.#page.keyboard.type(text);
  }

  /**
   * Presses `key` and reports whether the page kept it from the browser (`preventDefault`), so a
   * spec can prove that F3, F5 and F7 never reach their browser defaults. The probe listens last,
   * on `window` in the bubble phase, after the app's own listener.
   */
  async pressIsKeptFromBrowser(key: string): Promise<boolean> {
    await this.#page.evaluate(
      `window.__fdashKept = null; window.addEventListener("keydown", (event) => { window.__fdashKept = event.defaultPrevented; }, { once: true });`,
    );
    await this.#page.keyboard.press(key);
    return (await this.#page.evaluate("window.__fdashKept")) === true;
  }

  /** Runs `action` and returns the download it starts. */
  async download(action: () => Promise<void>): Promise<Download> {
    const download = this.#page.waitForEvent("download");
    await action();
    return download;
  }

  /** The theme the page applies (`system`, `light` or `dark`). */
  async expectTheme(theme: "system" | "light" | "dark"): Promise<void> {
    await expect.poll(() => this.#page.evaluate("document.documentElement.dataset.theme")).toBe(theme);
  }

  /** Focus is back on the Settings button (where it was before the dialog opened). */
  async expectSettingsButtonFocused(): Promise<void> {
    await expect(this.#page.getByRole("button", { name: "Settings" })).toBeFocused();
  }

  async openSettings(): Promise<void> {
    await this.#page.getByRole("button", { name: "Settings" }).click();
  }
}
