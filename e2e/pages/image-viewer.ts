import { expect, type FrameLocator, type Locator, type Page } from "@playwright/test";
import { Touch } from "./touch.ts";
import { Viewers } from "./viewers.ts";

const TITLE = "Image viewer";

/**
 * The built-in image viewer's page (M5 L7) inside the open viewer, whatever image it shows (the
 * viewer is renamed after each one, OQ-12): the picture named after the file shown, the Position
 * and Zoom statuses and the buttons named by what they do.
 */
export class ImageViewerPage {
  readonly #page: Page;
  readonly #frame: FrameLocator;
  readonly #element: Locator;

  constructor(page: Page) {
    this.#page = page;
    this.#element = new Viewers(page).shownFrameElement;
    this.#frame = this.#element.contentFrame();
  }

  /** The open viewer is the image viewer. */
  async expectOpen(): Promise<void> {
    await expect(this.#element).toHaveAttribute("title", TITLE);
  }

  image(name: string): Locator {
    return this.#frame.getByRole("img", { name, exact: true });
  }

  /** The image `name` is shown, decoded at its own size `width` × `height`. */
  async expectImage(name: string, width: number, height: number): Promise<void> {
    await expect(this.image(name)).toBeVisible();
    await expect(this.image(name)).toHaveJSProperty("naturalWidth", width);
    await expect(this.image(name)).toHaveJSProperty("naturalHeight", height);
  }

  get position(): Locator {
    return this.#frame.getByRole("status", { name: "Position" });
  }

  get zoom(): Locator {
    return this.#frame.getByRole("status", { name: "Zoom" });
  }

  /** Why the image is not shown (a read failed, a format the browser cannot show), when it is not. */
  get note(): Locator {
    return this.#frame.getByRole("note");
  }

  button(
    name:
      | "Previous image"
      | "Next image"
      | "Zoom in"
      | "Zoom out"
      | "Fit to window"
      | "Actual size"
      | "Retry",
  ): Locator {
    return this.#frame.getByRole("button", { name, exact: true });
  }

  /** Where a button sits horizontally, in CSS pixels (its left edge in the page). */
  async buttonLeft(name: "Zoom out" | "Zoom in" | "Fit to window"): Promise<number> {
    const box = await this.button(name).boundingBox();
    if (box === null) throw new Error(`The button ${name} is not drawn`);
    return box.x;
  }

  /** The drawn width of the picture, in CSS pixels. */
  async drawnWidth(name: string): Promise<number> {
    const box = await this.image(name).boundingBox();
    if (box === null) throw new Error(`The image ${name} is not drawn`);
    return box.width;
  }

  /** A key pressed in the page (the picture area has the focus from the start). */
  async press(key: string): Promise<void> {
    await expect(this.#element).toBeFocused();
    await this.#page.keyboard.press(key);
  }

  /** A finger swipes across the picture from right to left (`next`) or left to right. */
  async swipe(direction: "next" | "previous"): Promise<void> {
    const touch = new Touch(this.#page);
    const stage = this.#frame.getByRole("main");
    const [from, to] = direction === "next" ? [0.8, 0.2] : [0.2, 0.8];
    await touch.swipe(await touch.pointOf(stage, from, 0.5), await touch.pointOf(stage, to, 0.5));
  }
}
