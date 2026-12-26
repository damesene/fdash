import { expect, type FrameLocator, type Locator, type Page } from "@playwright/test";
import { Touch } from "./touch.ts";
import { Viewers } from "./viewers.ts";

interface Box {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

interface Mark {
  getBoundingClientRect(): Box;
}

interface Marks {
  readonly current: readonly string[];
  readonly found: readonly string[];
}

/** An element as far as the text at a point of it is asked for (the e2e code has no DOM types). */
interface Scroller {
  getBoundingClientRect(): Box;
  readonly clientHeight: number;
  readonly ownerDocument: {
    elementFromPoint(x: number, y: number): { readonly textContent: string | null } | null;
  };
}

/** A row under the header of the viewer. */
interface PanelRow {
  readonly row: Locator;
  readonly field: Locator;
  /** What came of it. */
  readonly outcome: Locator;
  readonly button: (label: string) => Locator;
}

/** The text viewer on a file it does not load whole: what is seen of it, and the bar that stands for all of it. */
export class LargeText {
  readonly #page: Page;
  readonly #fileName: string;

  constructor(page: Page, fileName: string) {
    this.#page = page;
    this.#fileName = fileName;
  }

  get #frame(): FrameLocator {
    return new Viewers(this.#page).page(this.#fileName, "Text viewer");
  }

  get text(): Locator {
    return this.#frame.getByRole("main");
  }

  get bar(): Locator {
    return this.#frame.getByRole("scrollbar", { name: "Place in the file", exact: true });
  }

  /** The bar for the width of the lines, there only without word wrap. */
  get lowerBar(): Locator {
    return this.#frame.getByRole("scrollbar", { name: "Place in the lines", exact: true });
  }

  /** A button of the viewer's header. */
  button(name: string): Locator {
    return this.#frame.getByRole("button", { name, exact: true });
  }

  async expectPressed(name: string, isPressed: boolean): Promise<void> {
    await expect(this.button(name)).toHaveAttribute("aria-pressed", String(isPressed));
  }

  /** The number of the line at the top, as the header says it, is the one the line says of itself. */
  async expectNumbered(): Promise<void> {
    await expect(async () => {
      const line = (await this.firstLine()).toLocaleString("en-US");
      const place = this.#frame.getByTestId("text-place");
      await expect(place).toHaveText(new RegExp(`Line ${line}$`), { timeout: 500 });
    }).toPass({ timeout: 10_000 });
  }

  /** The row under the header with this name ("Go to line"), its field and what came of it. */
  panel(name: string): PanelRow {
    const row = this.#frame.getByRole("region", { name, exact: true });
    const button = (label: string) => row.getByRole("button", { name: label, exact: true });
    return { row, field: row.getByRole("textbox"), outcome: row.getByRole("status"), button };
  }

  /** What is selected, said under the text. */
  get selected(): Locator {
    return this.#frame.getByRole("status", { name: "Selection", exact: true });
  }

  /** The line with this number is somewhere in the view. */
  async expectLineSeen(line: number): Promise<void> {
    await expect(async () => {
      const [first, last] = [await this.firstLine(), Number(/^Line (\d+) /.exec(await this.lastRow())?.[1])];
      expect(first).toBeLessThanOrEqual(line);
      expect(last).toBeGreaterThanOrEqual(line);
    }).toPass({ timeout: 10_000 });
  }

  /** The texts marked as the match the reader is at and as other ones, without those that are only near the view. */
  async #marks(): Promise<Marks> {
    return this.text.evaluate((element: Scroller) => {
      const view = element.getBoundingClientRect();
      const { highlights } = (globalThis as unknown as { CSS: { highlights: Map<string, Iterable<Mark>> } })
        .CSS;
      const seen = (name: string) =>
        [...(highlights.get(name) ?? [])]
          .filter((mark) => {
            const { left, right, top, bottom } = mark.getBoundingClientRect();
            return left >= view.left && right <= view.right && top >= view.top && bottom <= view.bottom;
          })
          .map(String);
      return { current: seen("current"), found: seen("found") };
    });
  }

  async expectMarked(marks: Marks): Promise<void> {
    await expect.poll(() => this.#marks()).toEqual(marks);
  }

  /** At least so many other matches are marked in the view. */
  async expectManyMarked(text: string, least: number): Promise<void> {
    const count = async () => (await this.#marks()).found.filter((mark) => mark === text).length;
    await expect.poll(count).toBeGreaterThanOrEqual(least);
  }

  /** The match the reader is at can be seen. */
  async expectMarkInView(text: string): Promise<void> {
    await expect.poll(async () => (await this.#marks()).current).toEqual([text]);
  }

  /** Lets fdash's searches of the text wait until they are released. */
  async holdSearches(): Promise<{ readonly release: () => Promise<void> }> {
    let release: () => void = () => undefined;
    const released = new Promise<void>((resolve) => (release = resolve));
    const url = /\/fs\/text\/matches\?/;
    await this.#page.route(url, async (route) => {
      await released;
      // The page may have given up on it.
      await route.fallback().catch(() => undefined);
    });
    return {
      release: async () => {
        release();
        await this.#page.unroute(url);
      },
    };
  }

  /** The text of the row \`down\` pixels under the top of the view. */
  async #rowAt(down: number): Promise<string> {
    return this.text.evaluate((element: Scroller, y) => {
      const { left, top } = element.getBoundingClientRect();
      const row = element.ownerDocument.elementFromPoint(
        left + 80,
        top + (y < 0 ? element.clientHeight + y : y),
      );
      return (row?.textContent ?? "").split("\n")[0] ?? "";
    }, down);
  }

  /** The number the line at the top says of itself. */
  async firstLine(): Promise<number> {
    return Number(/^Line (\d+) /.exec(await this.#rowAt(2))?.[1] ?? 0);
  }

  async expectFirstLine(line: number): Promise<void> {
    await expect.poll(() => this.firstLine()).toBe(line);
  }

  /** The line at the top is one of these. */
  async expectFirstLineIn(from: number, to: number): Promise<void> {
    await expect.poll(() => this.firstLine()).toBeGreaterThanOrEqual(from);
    expect(await this.firstLine()).toBeLessThanOrEqual(to);
  }

  /** The text of the row at the bottom of the view. */
  lastRow(): Promise<string> {
    return this.#rowAt(-14);
  }

  /** The line at the bottom of the view starts with this. */
  async expectLastRow(text: string): Promise<void> {
    await expect.poll(() => this.lastRow()).toBe(text);
  }

  /** Drags the thumb from where it is by a part of the bar's length. */
  async dragBar(part: number, options: { readonly steps?: number } = {}): Promise<void> {
    const box = await this.bar.boundingBox();
    if (box === null) throw new Error("The bar is not shown");
    const position = Number(await this.bar.getAttribute("aria-valuenow")) / 100;
    const [x, y] = [box.x + box.width / 2, box.y + 16 + position * (box.height - 32)];
    await this.#page.mouse.move(x, y);
    await this.#page.mouse.down();
    await this.#page.mouse.move(x, y + part * box.height, { steps: options.steps ?? 1 });
  }

  /** Drags the thumb from the top by a part of the bar's length, with a finger that comes down beside it. */
  async dragBarByFinger(part: number): Promise<void> {
    const box = await this.bar.boundingBox();
    if (box === null) throw new Error("The bar is not shown");
    const from = { x: box.x - 20, y: box.y + 16 };
    await new Touch(this.#page).swipe(from, { x: from.x, y: from.y + part * box.height });
  }

  async drop(): Promise<void> {
    await this.#page.mouse.up();
  }

  /** Presses the bar near its lower end. */
  async pressUnderThumb(): Promise<void> {
    const box = await this.bar.boundingBox();
    if (box === null) throw new Error("The bar is not shown");
    await this.#page.mouse.click(box.x + box.width / 2, box.y + box.height - 4);
  }

  /** Presses the lower bar near its right end. */
  async pressLowerBarEnd(): Promise<void> {
    const box = await this.lowerBar.boundingBox();
    if (box === null) throw new Error("The lower bar is not shown");
    await this.#page.mouse.click(box.x + box.width - 4, box.y + box.height / 2);
  }

  /** The bar tells a position of the file, in percent. */
  async expectPosition(from: number, to = from): Promise<void> {
    const percent = async () => Number(await this.bar.getAttribute("aria-valuenow"));
    await expect.poll(percent).toBeGreaterThanOrEqual(from);
    expect(await percent()).toBeLessThanOrEqual(to);
  }

  /** The ranges of files that are read from now on. */
  recordRanges(): readonly { readonly from: number; readonly to: number }[] {
    const ranges: { from: number; to: number }[] = [];
    this.#page.on("request", (request) => {
      const range = /^bytes=(\d+)-(\d+)$/.exec(request.headers().range ?? "");
      if (range !== null) ranges.push({ from: Number(range[1]), to: Number(range[2]) });
    });
    return ranges;
  }

  /** How many characters of the file the page holds in its text. */
  async loadedCharacters(): Promise<number> {
    return this.text.evaluate(
      (element: { textContent: string | null }) => (element.textContent ?? "").length,
    );
  }

  /** Copies what is selected and answers it as an editor would paste it. */
  async copied(): Promise<string> {
    return this.text.evaluate((element: { ownerDocument: object }) => {
      const view = element.ownerDocument as {
        execCommand(name: string): boolean;
        addEventListener(
          type: "copy",
          listener: (event: CopyEvent) => void,
          options: { once: boolean },
        ): void;
      };
      interface CopyEvent {
        readonly clipboardData: { getData(type: string): string } | null;
      }
      let text = "";
      view.addEventListener("copy", (event) => (text = event.clipboardData?.getData("text/plain") ?? ""), {
        once: true,
      });
      view.execCommand("copy");
      return text;
    });
  }
}
