import { expect, type Locator, type Page } from "@playwright/test";
import { Viewers } from "./viewers.ts";

/** The page's window, with what became of files dragged over it (the e2e code has no DOM types). */
interface DragWatchedElement {
  readonly ownerDocument: {
    readonly defaultView: {
      fdashFiles?: "refused" | "left to the browser";
      addEventListener(type: "dragover", listener: (event: { defaultPrevented: boolean }) => void): void;
    } | null;
  };
}

/** Files dragged from the computer over the page of the viewer on screen: the browser opens those left to it. */
export class ViewerFileDrag {
  readonly #main: Locator;

  constructor(page: Page) {
    this.#main = new Viewers(page).shownFrameElement.contentFrame().getByRole("main");
  }

  /** Notes from now on what the page does with them. */
  async watch(): Promise<void> {
    await this.#main.evaluate((element: DragWatchedElement) => {
      const view = element.ownerDocument.defaultView;
      // After the page's own listeners, so it sees what they did.
      view?.addEventListener("dragover", ({ defaultPrevented }) => {
        view.fdashFiles = defaultPrevented ? "refused" : "left to the browser";
      });
    });
  }

  async expectRefused(): Promise<void> {
    const seen = () =>
      this.#main.evaluate((element: DragWatchedElement) => element.ownerDocument.defaultView?.fdashFiles);
    await expect.poll(seen).toBe("refused");
  }
}
