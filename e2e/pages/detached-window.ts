import { expect, type Page } from "@playwright/test";
import { FdashApp } from "./fdash-app.ts";
import type { Viewers } from "./viewers.ts";

/**
 * A viewer in a window of its own (ADR-0038): the tab menu's "Move to a new window" opens it, "Attach
 * back" in its header gives the tab back. It has the viewer and a line for messages, nothing else.
 */
export class DetachedWindow {
  /** The page of the window. */
  readonly page: Page;
  readonly viewers: Viewers;
  readonly #app: FdashApp;

  private constructor(page: Page) {
    this.page = page;
    this.#app = new FdashApp(page);
    this.viewers = this.#app.viewers;
  }

  /** Moves the shown tab `name` of the left panel to a window. */
  static async open(app: FdashApp, mainPage: Page, name: string): Promise<DetachedWindow> {
    const opened = mainPage.waitForEvent("popup");
    await DetachedWindow.ask(app, name);
    return new DetachedWindow(await opened);
  }

  /** Chooses the command without waiting for a window. */
  static async ask(app: FdashApp, name: string): Promise<void> {
    await app.left.openTabMenu(name);
    await app.menus.choose(`Tab ${name}`, "Move to a new window");
  }

  async attachBack(fileName: string): Promise<void> {
    await this.viewers.viewer(fileName).getByRole("button", { name: "Attach back", exact: true }).click();
  }

  /** Escape closes the window, often before the press is over: Playwright then reports a page that is gone. */
  async closeWithEscape(fileName: string): Promise<void> {
    await this.viewers.pressInHeader(fileName, "Escape").catch((error: unknown) => {
      if (!this.page.isClosed()) throw error;
    });
    await this.expectClosed();
  }

  async expectMessage(text: string): Promise<void> {
    await expect(this.#app.messages.region).toContainText(text);
  }

  async expectClosed(): Promise<void> {
    await expect.poll(() => this.page.isClosed()).toBe(true);
  }
}
