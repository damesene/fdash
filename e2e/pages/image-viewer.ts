import { expect, type FrameLocator, type Locator, type Page, type Request } from "@playwright/test";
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

  /** The blurred placeholder drawn in the picture's place while the image loads (ADR-0034). */
  get placeholder(): Locator {
    return this.#frame.getByTestId("image-placeholder");
  }

  /** Only the placeholder is drawn: no picture named `name` yet. */
  async expectPlaceholder(name: string): Promise<void> {
    await expect(this.placeholder).toBeVisible();
    await expect(this.image(name)).toBeHidden();
  }

  /** The picture `name` is drawn in full and the placeholder is gone. */
  async expectDrawn(name: string, width: number, height: number): Promise<void> {
    await this.expectImage(name, width, height);
    await expect(this.placeholder).toBeHidden();
  }

  /**
   * Records what the viewer page reads from now on (requests of its frame only, not the list's
   * thumbnails): the files whose renditions it fetched, in order (from the rendition token's
   * readable part, `<payload>.<signature>`), and how many original reads (capability URLs) it made.
   */
  recordReads(): ViewerReads {
    const renditions: string[] = [];
    let originals = 0;
    this.#page.on("request", (request) => {
      if (!fromFrame(request, this.#page)) return;
      const url = new URL(request.url());
      if (url.pathname === "/api/v1/fs/rendition")
        renditions.push(fileOfToken(url.searchParams.get("token")));
      if (url.pathname === "/api/v1/fs/cap" && request.method() === "GET") originals += 1;
    });
    return { renditions: () => [...renditions], originals: () => originals };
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

/** What a viewer page read (see {@link ImageViewerPage.recordReads}). */
export interface ViewerReads {
  /** File names whose renditions the page fetched, in order. */
  readonly renditions: () => readonly string[];
  /** Reads of originals. */
  readonly originals: () => number;
}

/** Whether a request came from a frame inside the page (the viewer's), not the app itself. */
function fromFrame(request: Request, page: Page): boolean {
  try {
    return request.frame() !== page.mainFrame();
  } catch {
    // A service worker's request belongs to no frame.
    return false;
  }
}

/** The file name a rendition token names: the last part of its path. */
function fileOfToken(token: string | null): string {
  const body = token?.split(".")[0] ?? "";
  const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as { readonly p?: string };
  return payload.p?.split("/").at(-1) ?? "";
}
