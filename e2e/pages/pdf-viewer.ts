import { expect, type FrameLocator, type Locator, type Page } from "@playwright/test";
import { Viewers } from "./viewers.ts";

const TITLE = "PDF viewer";

/**
 * The built-in PDF viewer's page (M5, M1-17) inside a viewer opened on `fileName`: each page a
 * picture named "Page N" (busy until drawn), the Page and Zoom statuses and its buttons.
 */
export class PdfViewerPage {
  readonly #page: Page;
  readonly #frame: FrameLocator;
  readonly #fileName: string;

  constructor(page: Page, fileName: string) {
    this.#page = page;
    this.#fileName = fileName;
    this.#frame = new Viewers(page).page(fileName, TITLE);
  }

  pdfPage(number: number): Locator {
    return this.#frame.getByRole("img", { name: `Page ${String(number)}`, exact: true });
  }

  /** Page `number` is drawn: its canvas is shown, no longer busy, and has pixels. */
  async expectDrawn(number: number): Promise<void> {
    const canvas = this.pdfPage(number);
    await expect(canvas).toBeVisible();
    await expect(canvas).toHaveAttribute("aria-busy", "false");
    expect(
      await canvas.evaluate((element: { width: number; height: number }) => element.width),
    ).toBeGreaterThan(0);
  }

  /** Whether page `number` has dark pixels (its text) beside the white paper. */
  async hasInk(number: number): Promise<boolean> {
    return this.pdfPage(number).evaluate((element) => {
      const canvas = element as unknown as {
        width: number;
        height: number;
        getContext(kind: "2d"): {
          getImageData(x: number, y: number, w: number, h: number): { data: Uint8ClampedArray };
        };
      };
      const { data } = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height);
      for (let index = 0; index < data.length; index += 4) {
        if ((data[index] ?? 255) < 100 && (data[index + 3] ?? 0) > 0) return true;
      }
      return false;
    });
  }

  get position(): Locator {
    return this.#frame.getByRole("status", { name: "Page" });
  }

  get zoom(): Locator {
    return this.#frame.getByRole("status", { name: "Zoom" });
  }

  /** Why the document is not shown (a read failed, a password), when it is not. */
  get note(): Locator {
    return this.#frame.getByRole("note");
  }

  button(name: "Previous page" | "Next page" | "Zoom in" | "Zoom out" | "Fit to width" | "Retry"): Locator {
    return this.#frame.getByRole("button", { name, exact: true });
  }

  /** A key pressed in the page (its pages have the focus from the start). */
  async press(key: string): Promise<void> {
    await expect(new Viewers(this.#page).frameElement(this.#fileName, TITLE)).toBeFocused();
    await this.#page.keyboard.press(key);
  }
}
