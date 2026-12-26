import { expect, type FrameLocator, type Locator, type Page, type Route } from "@playwright/test";

/** An element whose computed custom properties are read (the e2e code has no DOM types). */
interface ThemedElement {
  readonly ownerDocument: {
    readonly documentElement: unknown;
    readonly defaultView: {
      getComputedStyle(element: unknown): { getPropertyValue(name: string): string };
    } | null;
  };
}

function tokenOf(element: ThemedElement, name: string): string {
  const view = element.ownerDocument.defaultView;
  return view === null ? "" : view.getComputedStyle(element).getPropertyValue(name).trim();
}

/** The token on the root element of the element's document (where the plugin SDK sets it). */
function rootTokenOf(element: ThemedElement, name: string): string {
  const view = element.ownerDocument.defaultView;
  const root = element.ownerDocument.documentElement;
  return view === null ? "" : view.getComputedStyle(root).getPropertyValue(name).trim();
}

/** A document with the mark of `markPage`, which a load would take away. */
interface MarkedElement {
  readonly ownerDocument: { fdashMarked?: boolean };
}

/**
 * Viewers of plugins (M5 L5, brief 8.7): a viewer is a tab (ADR-0038). It is drawn as a region named
 * after the file, in its panel or alone in a window of its own; over it (not inside) lies its page
 * in a frame named after the file and the viewer. "Open <name> with" lists the viewers of a file and
 * Download, with "Always use for .ext" when a viewer opens it.
 */
export class Viewers {
  readonly #page: Page;

  constructor(page: Page) {
    this.#page = page;
  }

  viewer(fileName: string): Locator {
    return this.#page.getByRole("region", { name: fileName, exact: true });
  }

  /**
   * The open viewer whatever file it shows now (a page that steps through its folder renames it,
   * OQ-12): the region with a heading and the place of a page.
   */
  get shown(): Locator {
    return (
      this.#page
        .getByRole("region")
        .filter({ has: this.#page.getByRole("heading") })
        .filter({ has: this.#page.getByRole("group") })
        // Not the panel around it.
        .filter({ hasNot: this.#page.getByRole("region") })
    );
  }

  /**
   * The page element of the viewer on screen and the page in it, whatever file it shows; the pages
   * of viewers behind other tabs stay loaded but hidden.
   */
  get shownFrameElement(): Locator {
    return this.#page.getByTestId("viewer-page").filter({ visible: true });
  }

  /** The open viewer is named after the file it shows now. */
  async expectShowing(fileName: string): Promise<void> {
    await expect(this.shown).toHaveAccessibleName(fileName);
  }

  /** The page element of the viewer on screen (one at a time; `expectPage` checks its names). */
  frameElement(_fileName: string, _viewerTitle: string): Locator {
    return this.shownFrameElement;
  }

  /** The page on screen is this viewer's, on this file; also while a dialog in front hides the region. */
  async expectPage(fileName: string, viewerTitle: string): Promise<void> {
    await expect(this.shownFrameElement).toHaveAttribute("title", `${fileName}, ${viewerTitle}`);
  }

  /** The names of the loaded pages (their frames' titles), on screen and behind other tabs. */
  async #pageNames(frames = this.#page.getByTestId("viewer-page")): Promise<(string | null)[]> {
    const elements = await frames.all();
    return Promise.all(elements.map((element) => element.getAttribute("title")));
  }

  /** The page inside the viewer's frame. */
  page(fileName: string, viewerTitle: string): FrameLocator {
    return this.frameElement(fileName, viewerTitle).contentFrame();
  }

  async expectOpen(fileName: string, viewerTitle: string): Promise<void> {
    await expect(this.viewer(fileName)).toBeVisible();
    await this.expectPage(fileName, viewerTitle);
  }

  /** The viewer is open but not on screen: its tab is behind another one, its page still loaded. */
  async expectBehind(fileName: string, viewerTitle: string): Promise<void> {
    await expect(this.viewer(fileName)).toBeHidden();
    const name = `${fileName}, ${viewerTitle}`;
    await expect.poll(() => this.#pageNames()).toContain(name);
    await expect.poll(() => this.#pageNames(this.shownFrameElement)).not.toContain(name);
  }

  /** The viewer is as wide as the window. */
  async expectFillsWindow(fileName: string): Promise<void> {
    const width = await this.#windowWidth();
    await expect.poll(async () => (await this.viewer(fileName).boundingBox())?.width).toBe(width);
  }

  /** The buttons of the viewer's header, the last at its end with no gap after it. */
  async expectHeaderButtons(fileName: string, names: readonly string[]): Promise<void> {
    const buttons = this.viewer(fileName).getByRole("button");
    const labels = async () =>
      Promise.all((await buttons.all()).map((button) => button.getAttribute("aria-label")));
    await expect.poll(labels).toEqual(names);
    const last = await (await this.#headerEnd(fileName)).boundingBox();
    const header = await this.viewer(fileName).boundingBox();
    if (last === null || header === null) throw new Error("The viewer is not shown");
    expect(header.x + header.width - (last.x + last.width)).toBeLessThanOrEqual(16);
  }

  /** Asked of the page, as Playwright knows no viewport size for a window of the desktop app. */
  #windowWidth(): Promise<number> {
    return this.#page.evaluate<number>("innerWidth");
  }

  /** The test log viewer's page: its heading and its text region, named "Log". */
  async expectLogPage(fileName: string, heading: string, text: string): Promise<void> {
    const page = this.page(fileName, "Log viewer");
    await expect(page.getByRole("heading")).toHaveText(heading);
    await expect(page.getByLabel("Log", { exact: true })).toContainText(text);
  }

  /**
   * A theme token (`--fd-surface`) as the viewer's page has it on its root element, which the SDK
   * sets from what fdash sent (brief 8.7), and as fdash has it around the page's frame. Read
   * through the page's `main` region (the built-in viewers have one).
   */
  async themeToken(
    fileName: string,
    viewerTitle: string,
    name: string,
  ): Promise<{ readonly page: string; readonly app: string }> {
    const page = await this.page(fileName, viewerTitle).getByRole("main").evaluate(rootTokenOf, name);
    const app = await this.frameElement(fileName, viewerTitle).evaluate(tokenOf, name);
    return { page, app };
  }

  /** The viewer's page has fdash's current value of a theme token, and it is not empty. */
  async expectThemeFollowed(fileName: string, viewerTitle: string, name: string): Promise<string> {
    await expect
      .poll(async () => {
        const token = await this.themeToken(fileName, viewerTitle, name);
        return token.page !== "" && token.page === token.app;
      })
      .toBe(true);
    return (await this.themeToken(fileName, viewerTitle, name)).page;
  }

  async expectClosed(fileName: string): Promise<void> {
    await expect(this.viewer(fileName)).toBeHidden();
    await expect
      .poll(async () => (await this.#pageNames()).filter((name) => name?.startsWith(`${fileName}, `)))
      .toEqual([]);
  }

  /** The text viewer's text (its focusable text region, named by the file). */
  textOf(fileName: string): Locator {
    return this.page(fileName, "Text viewer").getByLabel(fileName, { exact: true });
  }

  /**
   * What the viewer's page can reach of fdash, tried from inside it: fdash's page (its document)
   * and cookies, and its origin. A sandboxed page gets `blocked`, `blocked` and `null`.
   */
  async sandboxProbe(fileName: string, viewerTitle: string): Promise<readonly string[]> {
    const element = await this.frameElement(fileName, viewerTitle).elementHandle();
    const handle = await element?.contentFrame();
    if (handle == null) throw new Error("The viewer has no page");
    return handle.evaluate(`(() => {
      const attempt = (read) => { try { read(); return "reachable"; } catch { return "blocked"; } };
      return [attempt(() => window.parent.document.title), attempt(() => document.cookie), String(window.origin)];
    })()`);
  }

  /** Marks the open viewer's document; `expectSamePage` tells whether it was loaded again since. */
  async markPage(): Promise<void> {
    await this.shownFrameElement
      .contentFrame()
      .getByRole("main")
      .evaluate((element: MarkedElement) => {
        element.ownerDocument.fdashMarked = true;
      });
  }

  /** The viewer's page is as wide as the window. */
  async expectPageFills(): Promise<void> {
    const width = await this.#windowWidth();
    await expect.poll(async () => (await this.shownFrameElement.boundingBox())?.width).toBe(width);
  }

  async expectSamePage(): Promise<void> {
    expect(await this.#isMarked()).toBe(true);
  }

  /** The page on screen was loaded since `markPage`. */
  async expectOtherPage(): Promise<void> {
    expect(await this.#isMarked()).toBe(false);
  }

  #isMarked(): Promise<boolean> {
    return this.shownFrameElement
      .contentFrame()
      .getByRole("main")
      .evaluate((element: MarkedElement) => element.ownerDocument.fdashMarked === true);
  }

  /** The text viewer's status line (size, encoding) and its note (an encoding fallback). */
  statusOf(fileName: string): Locator {
    return this.page(fileName, "Text viewer").getByRole("status", { name: "File", exact: true });
  }

  noteOf(fileName: string): Locator {
    return this.page(fileName, "Text viewer").getByRole("note");
  }

  /** The text viewer's Retry, offered after a read failed (m6-plan item 16). */
  retryOf(fileName: string): Locator {
    return this.page(fileName, "Text viewer").getByRole("button", { name: "Retry", exact: true });
  }

  /**
   * Holds the scripts of viewer pages (their bundles, not the SDK's head script), so a page is
   * drawn but never connects to fdash until `release`: what it shows then comes from its URL alone.
   */
  async holdPageScripts(): Promise<{ readonly release: () => Promise<void> }> {
    const held: Route[] = [];
    const matches = (url: URL) =>
      /\/plugins\/[^/]+\/[^/]+\/assets\/dist\/ui\/assets\/[^/]+\.js$/.test(url.pathname);
    const hold = (route: Route) => {
      held.push(route);
    };
    await this.#page.route(matches, hold);
    return {
      release: async () => {
        await this.#page.unroute(matches, hold);
        for (const route of held.splice(0)) await route.continue().catch(() => undefined);
      },
    };
  }

  /** Scrolls the text viewer to its end, again and again until `text` shows (parts load on the way). */
  async scrollUntilShown(fileName: string, text: string): Promise<void> {
    const region = this.textOf(fileName);
    const main = this.page(fileName, "Text viewer").getByRole("main");
    await expect(async () => {
      await main.evaluate((element: { scrollTop: number; scrollHeight: number }) => {
        element.scrollTop = element.scrollHeight;
      });
      await expect(region).toContainText(text, { timeout: 1000 });
    }).toPass({ timeout: 20_000 });
  }

  /** A key pressed while the viewer's page has the focus (it starts with it). */
  async pressInPage(fileName: string, viewerTitle: string, key: string): Promise<void> {
    await this.expectPageFocused(fileName, viewerTitle);
    await this.#page.keyboard.press(key);
  }

  /** The viewer's page has the focus, so keys go to it. */
  async expectPageFocused(fileName: string, viewerTitle: string): Promise<void> {
    await expect(this.frameElement(fileName, viewerTitle)).toBeFocused();
  }

  /** The viewer's page was loaded from `origin` (the desktop app serves pages through `fdash:`). */
  async expectPageFrom(fileName: string, viewerTitle: string, origin: string): Promise<void> {
    const source = await this.frameElement(fileName, viewerTitle).evaluate(
      (element) => (element as { src: string }).src,
    );
    expect(source.startsWith(origin), source).toBe(true);
  }

  /**
   * In the desktop app: every button of the viewer's header lies inside the title bar area, clear
   * of the OS window buttons beside it, and the title ends before the first of them.
   */
  async expectClearOfWindowButtons(fileName: string): Promise<void> {
    const area = await this.#page.evaluate<{ x: number; right: number; bottom: number }>(
      "(({ x, right, bottom }) => ({ x, right, bottom }))(navigator.windowControlsOverlay.getTitlebarAreaRect())",
    );
    const width = await this.#windowWidth();
    expect(area.right - area.x, "the OS buttons take a part of the window's width").toBeLessThan(width);
    const buttons = await this.viewer(fileName).getByRole("button").all();
    expect(buttons.length).toBeGreaterThan(0);
    const starts: number[] = [];
    for (const button of buttons) {
      const box = await button.boundingBox();
      if (box === null) throw new Error("A button of the viewer is not shown");
      expect(box.x).toBeGreaterThanOrEqual(area.x);
      expect(box.x + box.width, "clear of the OS buttons").toBeLessThanOrEqual(area.right);
      expect(box.y + box.height).toBeLessThanOrEqual(area.bottom);
      starts.push(box.x);
    }
    const title = await this.viewer(fileName).getByRole("heading", { name: fileName }).boundingBox();
    if (title === null) throw new Error("The viewer's title is not shown");
    expect(title.x + title.width, "the title before the buttons").toBeLessThanOrEqual(Math.min(...starts));
  }

  /** The file's name in the viewer's header, outside its page. */
  header(fileName: string): Locator {
    return this.viewer(fileName).getByRole("heading", { name: fileName, exact: true });
  }

  /** The last button of the viewer's header, beside its page; its heading where it has none (touch). */
  async #headerEnd(fileName: string): Promise<Locator> {
    await expect(this.header(fileName)).toBeVisible();
    const buttons = await this.viewer(fileName).getByRole("button").all();
    return buttons.at(-1) ?? this.header(fileName);
  }

  /** A key pressed with the focus on the viewer's header, so outside its page. */
  async pressInHeader(fileName: string, key: string): Promise<void> {
    const control = await this.#headerEnd(fileName);
    await control.focus();
    await control.press(key);
  }

  /** The last control of the viewer's header has the focus. */
  async expectHeaderEndFocused(fileName: string): Promise<void> {
    await expect(await this.#headerEnd(fileName)).toBeFocused();
  }

  /** Tab past the page's last control goes to the viewer's header, not behind it. */
  async leavePageWithTab(fileName: string): Promise<void> {
    await expect(async () => {
      await this.#page.keyboard.press("Tab");
      await expect(await this.#headerEnd(fileName)).toBeFocused({ timeout: 500 });
    }).toPass({ timeout: 10_000 });
  }

  /** No dialog is open over the viewer (none of the app's commands ran). */
  async expectNothingAsked(): Promise<void> {
    await expect(this.#page.getByRole("dialog")).toHaveCount(0);
  }

  /** Closes the viewer with the X of its tab, which only the strip has. */
  async close(fileName: string): Promise<void> {
    await this.#page
      // Hidden from assistive technology (a tab list holds only tabs, m6-accessibility item 18).
      .getByRole("button", { name: `Close ${fileName}`, exact: true, includeHidden: true })
      .filter({ visible: true })
      .click();
    await this.expectClosed(fileName);
  }

  /** The button of the open viewer that asks for another one. */
  switchButton(fileName: string): Locator {
    return this.viewer(fileName).getByRole("button", { name: "Open with another viewer", exact: true });
  }

  /** The open viewer's "Open with another viewer". */
  async switchViewer(fileName: string): Promise<void> {
    await this.switchButton(fileName).click();
  }

  openWith(fileName: string): Locator {
    return this.#page.getByRole("dialog", { name: `Open ${fileName} with`, exact: true });
  }

  async expectChoices(fileName: string, viewers: readonly string[]): Promise<void> {
    await expect(this.openWith(fileName).getByRole("listitem")).toHaveText([...viewers]);
  }

  /** Chooses "Download" in "Open <name> with" (the browser downloads the file, no viewer opens). */
  async download(fileName: string): Promise<void> {
    await this.openWith(fileName).getByRole("button", { name: "Download", exact: true }).click();
  }

  /** Chooses a viewer, with "Always use for <extension>" ticked first when `always` is given. */
  async choose(fileName: string, viewer: string, always?: string): Promise<void> {
    const dialog = this.openWith(fileName);
    if (always !== undefined)
      await dialog.getByRole("checkbox", { name: `Always use for ${always}` }).check();
    await dialog.getByRole("button", { name: viewer, exact: true }).click();
    await expect(dialog).toBeHidden();
  }
}
