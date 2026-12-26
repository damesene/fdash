import {
  type FramePage,
  fileAccess,
  openViewer,
  pageElement,
  READING_TEXT,
  viewerChrome,
} from "@fdash-app/plugin-sdk/web";
import { FileBytes, FileReplaced } from "./file-bytes.ts";
import { httpRanges } from "./http-ranges.ts";
import { savedByte } from "./saved-place.ts";
import { sizeText } from "./shown-text.ts";
import { positionOf, type Seen, TextBar, targetOf } from "./text-bar.ts";
import { ENCODING_NAMES } from "./text-encoding.ts";
import { TextFile } from "./text-file.ts";
import { TextSelection } from "./text-selection.ts";
import { DomTextView } from "./text-view.ts";
import { type Target, TextWindow } from "./text-window.ts";
import { watchTouchScroll } from "./touch-scroll.ts";

/**
 * The text viewer's page (brief 8.7). A small file is read whole and the browser scrolls it; of a large one only the text around
 * what is seen is loaded (`TextWindow`), and a bar of the page's own stands for all of it. fdash's keys (Escape, F3) and theme
 * reach it through the SDK, as does the page shell (header, status, note, Retry, focus).
 */

const element = <T extends HTMLElement>(id: string) => pageElement<T>(document, id);
const scroller = element<HTMLElement>("scroller");
const text = element<HTMLPreElement>("text");
const barElement = element<HTMLElement>("bar");
const placeText = element<HTMLElement>("place");
const chrome = viewerChrome({
  status: element<HTMLParagraphElement>("status"),
  notice: element<HTMLParagraphElement>("notice"),
  retry: element<HTMLButtonElement>("retry"),
});

/** What the reader does to go elsewhere before the text is there. */
const READER_ACTS = ["keydown", "pointerdown", "wheel"] as const;

class TextPage {
  readonly #page: FramePage;
  readonly #bytes: FileBytes;
  readonly #forgetUrl: () => void;
  readonly #file: TextFile;
  readonly #view: DomTextView;
  readonly #window: TextWindow;
  readonly #bar: TextBar;
  readonly #selection: TextSelection;
  /** Where the first paint will be. */
  #first: number;
  #isShown = false;
  #isUpdating = false;
  #hasBroken = false;

  constructor(page: FramePage, path: Parameters<typeof fileAccess>[1]) {
    const access = fileAccess(page, path);
    this.#page = page;
    this.#forgetUrl = () => access.forget();
    this.#bytes = new FileBytes(httpRanges(access));
    this.#file = new TextFile(this.#bytes);
    this.#view = new DomTextView(
      { scroller, text, measuring: element("measuring") },
      () => this.#file.encoding,
    );
    this.#window = new TextWindow(this.#file, this.#view);
    this.#first = savedByte(page.state);
    this.#bar = new TextBar(
      { bar: barElement, thumb: element("thumb"), label: element("bar-label") },
      {
        onDrag: (position) => void this.#window.dragTo(targetOf(position, this.#file)),
        onDrop: () => this.#update(),
        onPage: (direction) => scroller.scrollBy({ top: direction * scroller.clientHeight * 0.9 }),
        nameOf: (position) => this.#nameOf(position),
      },
    );
    this.#selection = new TextSelection(
      {
        text,
        isWhole: () => this.#window.isWhole,
        loadedBytes: () => {
          const { blocks } = this.#view;
          return (blocks.at(-1)?.to ?? 0) - (blocks[0]?.from ?? 0);
        },
        fileBytes: () => this.#file.end,
      },
      element("selected"),
    );
    this.#listen();
  }

  #listen(): void {
    this.#view.onDrawn = ({ lines }) => {
      this.#hasBroken ||= lines.some((line) => line.text.includes("\ufffd"));
    };
    this.#view.onChanged = () => this.#update();
    this.#window.onFailed = (error) => this.#fail(error);
    this.#window.onSelectionDropped = () => this.#selection.dropped();
    chrome.onRetry(() => void this.#retry());
    watchTouchScroll(scroller, (isTouched) => {
      this.#window.isTouched = isTouched;
      if (!isTouched) this.#update();
    });
    const stayAtStart = () => {
      this.#first = 0;
    };
    for (const act of READER_ACTS) scroller.addEventListener(act, stayAtStart, { passive: true });
    document.addEventListener("keydown", (event) => this.#key(event));
  }

  #key(event: KeyboardEvent): void {
    if (event.target instanceof HTMLInputElement || event.altKey || event.shiftKey) return;
    const isCommand = event.ctrlKey || event.metaKey;
    if (isCommand && event.key.toLowerCase() === "a") {
      event.preventDefault();
      this.#selection.selectAll();
    }
    // In a large file the browser knows only the ends of what is loaded.
    if (!this.#isShown || this.#file.isSmall) return;
    if (event.key === "Home") {
      event.preventDefault();
      void this.#window.goTo({ byte: this.#file.start, fraction: 0 });
    } else if (event.key === "End") {
      event.preventDefault();
      void this.#goToEnd();
    }
  }

  /** The end the file has now, not when it was looked at last. */
  async #goToEnd(): Promise<void> {
    try {
      await this.#bytes.refresh();
    } catch (error) {
      this.#fail(error);
      return;
    }
    await this.#window.goTo({ byte: this.#file.end, fraction: 1 });
  }

  /** Reads the file and shows it where the reader was. */
  async open(): Promise<void> {
    this.#hasBroken = false;
    try {
      await this.#file.open(this.#first);
    } catch (error) {
      this.#fail(error);
      return;
    }
    scroller.classList.toggle("large", !this.#file.isSmall);
    const target: Target = { byte: Math.min(this.#first, this.#file.end), fraction: 0 };
    if (!(await this.#window.goTo(target))) return;
    this.#isShown = true;
    if (this.#file.isBinary)
      chrome.note("This looks like a binary file: shown as text, control characters as symbols.");
    this.#update();
  }

  #fail(error: unknown): void {
    if (error instanceof FileReplaced) {
      this.#first = this.#isShown ? this.#view.place.byte : this.#first;
      this.#isShown = false;
      chrome.fail("The file has changed.", { retry: true });
      return;
    }
    const reason = error instanceof Error ? error.message : String(error);
    const status = this.#isShown ? this.#status() : "Not read";
    chrome.fail(`The file could not be read: ${reason}`, { retry: true, status });
  }

  /** Reads again after a failure (the server is back, the connection too) with a new URL. */
  async #retry(): Promise<void> {
    this.#forgetUrl();
    if (!this.#isShown) await this.open();
    else {
      await this.#window.retry();
      this.#update();
    }
  }

  /** Once before the next paint, however much changed. */
  #update(): void {
    if (this.#isUpdating) return;
    this.#isUpdating = true;
    requestAnimationFrame(() => {
      this.#isUpdating = false;
      if (this.#isShown) this.#show();
    });
  }

  #show(): void {
    void this.#window.fill();
    this.#selection.look();
    if (this.#window.isGoing) return;
    const { byte } = this.#view.place;
    this.#page.saveState(() => ({ byte: this.#view.place.byte }));
    const seen: Seen = {
      top: byte,
      bottom: this.#view.byteAt(scroller.clientHeight),
      start: this.#file.start,
      end: this.#file.end,
    };
    const isSmall = this.#file.isSmall;
    barElement.hidden = isSmall;
    placeText.hidden = isSmall;
    if (!isSmall) {
      this.#bar.show(seen);
      placeText.textContent = this.#nameOf(positionOf(seen));
    }
    chrome.status(this.#status());
    if (this.#file.isBinary) return;
    if (this.#file.encoding === "windows-1252")
      chrome.note("This file is not valid UTF-8: shown as Windows-1252.");
    else if (this.#hasBroken) chrome.note("Some bytes are no valid text: shown as \ufffd.");
  }

  #status(): string {
    return `${sizeText(this.#file.end)} · ${ENCODING_NAMES[this.#file.encoding]}`;
  }

  #nameOf(position: number): string {
    const { byte } = targetOf(position, this.#file);
    return `${String(Math.round(position * 100))} %, ${sizeText(byte)}`;
  }
}

async function start(): Promise<void> {
  const opened = await openViewer(window, { region: scroller, chrome, noFile: "No file to show." });
  if (opened === undefined) return;
  chrome.status(READING_TEXT);
  await new TextPage(opened.page, opened.file.path).open();
}

void start();
