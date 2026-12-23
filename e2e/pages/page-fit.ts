import { expect, type Locator, type Page } from "@playwright/test";

/** The window widths the page must fit at: phones, the layout switch and a desktop. */
const PAGE_FIT_WIDTHS = [320, 412, 860, 940, 1400] as const;

/** Runs `check` at every width of {@link PAGE_FIT_WIDTHS}, in the layout each width gets. */
export async function atEveryWidth(
  app: { readonly resizeTo: (width: number) => Promise<void> },
  check: (width: number) => Promise<void>,
): Promise<void> {
  for (const width of PAGE_FIT_WIDTHS) {
    await app.resizeTo(width);
    await check(width);
  }
}

interface Box {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

/** What one element that must never scroll reports after it was asked to scroll. */
interface Container {
  readonly name: string;
  readonly scrollWidth: number;
  readonly clientWidth: number;
  readonly scrollHeight: number;
  readonly clientHeight: number;
  readonly scrollLeft: number;
  readonly scrollTop: number;
}

interface PageMeasure {
  readonly containers: readonly Container[];
  readonly windowScroll: readonly number[];
  readonly overlays: readonly (Box & { readonly name: string })[];
  readonly viewport: { readonly width: number; readonly height: number };
}

/**
 * Measures, in the page: the document, `body` and every ancestor of `main` (with `main` itself)
 * after asking each to scroll as far as it can, the window's scroll position, and the boxes of
 * every open dialog and menu. Elements are named by tag and id or first class, for messages only.
 */
const MEASURE = `(() => {
  const name = (element) =>
    element.tagName.toLowerCase() + (element.id ? "#" + element.id : element.classList[0] ? "." + element.classList[0] : "");
  const main = document.querySelector("main");
  const chain = [];
  for (let element = main; element !== null; element = element.parentElement) chain.push(element);
  if (!chain.includes(document.body)) chain.push(document.body, document.documentElement);
  window.scrollTo(100000, 100000);
  for (const element of chain) element.scrollTo(100000, 100000);
  const containers = chain.map((element) => ({
    name: name(element),
    scrollWidth: element.scrollWidth,
    clientWidth: element.clientWidth,
    scrollHeight: element.scrollHeight,
    clientHeight: element.clientHeight,
    scrollLeft: element.scrollLeft,
    scrollTop: element.scrollTop,
  }));
  // Outermost overlays only: a menu inside a sheet scrolls there and may be taller than it.
  const OVERLAY = "dialog[open], [role=dialog], [role=alertdialog], [role=menu]";
  const overlays = [...document.querySelectorAll(OVERLAY)]
    .filter((element) => element.getClientRects().length > 0 && element.parentElement?.closest(OVERLAY) == null)
    .map((element) => {
      const box = element.getBoundingClientRect();
      return { name: element.getAttribute("aria-label") ?? name(element), left: box.left, top: box.top, right: box.right, bottom: box.bottom };
    });
  return {
    containers,
    windowScroll: [window.scrollX, window.scrollY],
    overlays,
    viewport: { width: window.innerWidth, height: window.innerHeight },
  };
})()`;

/** An element as {@link breakShell} sees it (the e2e code has no DOM types). */
interface Breakable {
  readonly parentElement: Breakable | null;
  readonly ownerDocument: { createElement(tag: "div"): Breakable };
  readonly style: { cssText: string };
  prepend(child: Breakable): void;
  scrollTop: number;
  scrollLeft: number;
}

/** Runs in the page: see {@link PageFit.breakForSelfTest}. */
function breakShell(main: Breakable, how: "wide" | "tall"): void {
  const shell = main.parentElement;
  if (shell === null) throw new Error("main has no parent");
  const block = main.ownerDocument.createElement("div");
  block.style.cssText = how === "wide" ? "width:3000px;height:3000px;flex:none" : "height:3000px;flex:none";
  shell.prepend(block);
  if (how === "wide") {
    shell.scrollTop = 400;
    shell.scrollLeft = 400;
  }
}

/**
 * The owner's rule that the app never scrolls or overflows as a whole (docs/testing.md, "Page
 * overflow"). `html`, `body`, `#root` and the shell clip their content, so their sizes alone prove
 * nothing: the check asks every ancestor of `main` to scroll, and expects none to have anything to
 * scroll to, and it expects the header, the tab strips, `main` and the bottom toolbar to lie fully
 * inside the viewport.
 */
export class PageFit {
  readonly #page: Page;

  constructor(page: Page) {
    this.#page = page;
  }

  /** The parts of the app that must always be on screen (those rendered in the current layout). */
  get #frame(): Locator[] {
    const page = this.#page;
    // A modal dialog hides the rest from assistive technology; the parts stay on screen.
    const hidden = { includeHidden: true };
    return [
      page.getByRole("banner", hidden),
      page.getByRole("main", hidden),
      page.getByTestId("tab-strip-scroller"),
      page.getByRole("toolbar", { name: "Function keys", ...hidden }),
      page.getByRole("toolbar", { name: "Actions", ...hidden }),
    ];
  }

  async expectNoPageOverflow(): Promise<void> {
    const measure = await this.#page.evaluate<PageMeasure>(MEASURE);
    for (const element of measure.containers) {
      expect(element.scrollWidth, `${element.name} content width`).toBeLessThanOrEqual(element.clientWidth);
      expect(element.scrollHeight, `${element.name} content height`).toBeLessThanOrEqual(
        element.clientHeight,
      );
      expect([element.scrollLeft, element.scrollTop], `${element.name} scroll`).toEqual([0, 0]);
    }
    expect(measure.windowScroll, "page scroll").toEqual([0, 0]);
    const { width, height } = measure.viewport;
    for (const overlay of measure.overlays) expectInside(overlay, overlay.name, width, height);
    let framed = 0;
    for (const part of this.#frame) {
      for (const element of await part.all()) {
        if (!(await element.isVisible())) continue;
        const box = await element.boundingBox();
        if (box === null) continue;
        framed += 1;
        const name =
          (await element.getAttribute("aria-label")) ??
          (await element.evaluate((node: { tagName: string }) => node.tagName));
        expectInside(
          { left: box.x, top: box.y, right: box.x + box.width, bottom: box.y + box.height },
          name,
          width,
          height,
        );
      }
    }
    // At least the header and main: a check that found nothing proves nothing.
    expect(framed, "parts of the app measured").toBeGreaterThanOrEqual(2);
    // A wheel over the app scrolls at most an inner area, never the page.
    await this.#page.mouse.wheel(400, 400);
    await expect.poll(() => this.#page.evaluate("[window.scrollX, window.scrollY]")).toEqual([0, 0]);
  }

  /**
   * For the check's own test only: breaks the rule the way a real bug would. `wide` puts a
   * 3000 x 3000 px block into the shell and scrolls the shell by 400 px both ways (the review's
   * probe); `tall` makes the shell's content taller than the shell without scrolling it.
   */
  async breakForSelfTest(kind: "wide" | "tall"): Promise<void> {
    await this.#page.getByRole("main").evaluate(breakShell, kind);
  }
}

function expectInside(box: Box, name: string, width: number, height: number): void {
  expect(box.left, `${name} left`).toBeGreaterThanOrEqual(0);
  expect(box.top, `${name} top`).toBeGreaterThanOrEqual(0);
  expect(box.right, `${name} right`).toBeLessThanOrEqual(width + 0.5);
  expect(box.bottom, `${name} bottom`).toBeLessThanOrEqual(height + 0.5);
}
