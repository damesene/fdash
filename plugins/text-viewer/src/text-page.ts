/**
 * The page of the text viewer around its text: reads the file, shows where the reader is on the bars and in the header, and keeps
 * that place for the next start. What else the viewer offers (options, following, lines, search) works through it.
 */

import { type FrameFile, type FramePage, fileAccess, type ViewerChrome } from "@fdash-app/plugin-sdk/web";
import { FileBytes, FileReplaced } from "./file-bytes.ts";
import { httpRanges } from "./http-ranges.ts";
import { savedByte } from "./saved-place.ts";
import { sizeText } from "./shown-text.ts";
import { positionOf, targetOf } from "./text-bar.ts";
import { type BarsElements, TextBars } from "./text-bars.ts";
import { ENCODING_NAMES } from "./text-encoding.ts";
import { TextFile } from "./text-file.ts";
import { TextSelection } from "./text-selection.ts";
import { DomTextView } from "./text-view.ts";
import { type Target, TextWindow } from "./text-window.ts";
import { watchTouchScroll } from "./touch-scroll.ts";

export interface PageElements extends BarsElements {
  readonly text: HTMLElement;
  /** Where blocks are measured before they are shown. */
  readonly measuring: HTMLElement;
  /** Where in a large file the reader is. */
  readonly place: HTMLElement;
  /** What is said of the selection. */
  readonly selected: HTMLElement;
}

/** What the reader does to go elsewhere before the text is there. */
const READER_ACTS = ["keydown", "pointerdown", "wheel"] as const;

export class TextPage {
  readonly bytes: FileBytes;
  readonly file: TextFile;
  readonly view: DomTextView;
  readonly window: TextWindow;
  readonly #page: FramePage;
  readonly #elements: PageElements;
  readonly #chrome: ViewerChrome;
  readonly #bars: TextBars;
  readonly #selection: TextSelection;
  readonly #forgetUrl: () => void;
  readonly #listeners: (() => void)[] = [];
  #anew: () => void = () => undefined;
  /** Where the first paint will be. */
  #first: Target;
  /** What else is said of the place in the header. */
  detail: () => string | undefined = () => undefined;
  /** Called when the file is another one; answers whether that is taken care of. */
  onReplaced: () => boolean = () => false;
  #isShown = false;
  #isUpdating = false;
  #news: string | undefined;

  constructor(opened: { page: FramePage; file: FrameFile }, elements: PageElements, chrome: ViewerChrome) {
    const access = fileAccess(opened.page, opened.file.path);
    this.#page = opened.page;
    this.#elements = elements;
    this.#chrome = chrome;
    this.#forgetUrl = () => access.forget();
    this.bytes = new FileBytes(httpRanges(access));
    this.file = new TextFile(this.bytes);
    this.view = new DomTextView(elements, () => this.file.encoding);
    this.window = new TextWindow(this.file, this.view, {
      pause: () => new Promise((resolve) => setTimeout(resolve)),
    });
    this.#first = { byte: savedByte(this.#page.state), fraction: 0 };
    this.#bars = new TextBars(elements, {
      onDrag: (position) => void this.window.dragTo(targetOf(position, this.file)),
      onDrop: () => this.update(),
      nameOf: (position) => this.#nameOf(position),
    });
    this.#selection = new TextSelection(
      {
        text: elements.text,
        isWhole: () => this.window.isWhole,
        loadedBytes: () => {
          const { blocks } = this.view;
          return (blocks.at(-1)?.to ?? 0) - (blocks[0]?.from ?? 0);
        },
        fileBytes: () => this.file.end,
      },
      elements.selected,
    );
    this.#listen();
  }

  /** Whether there is text to be seen. */
  get isShown(): boolean {
    return this.#isShown;
  }

  /** Calls `listener` when another text or another part of it is seen, at most once for each paint. */
  onSeen(listener: () => void): void {
    this.#listeners.push(listener);
  }

  /** Calls `listener` when the file is read anew: places in it are none any more. */
  onAnew(listener: () => void): void {
    this.#anew = listener;
  }

  /** Says something beside the status until it is taken back with `undefined`. */
  tell(news: string | undefined): void {
    this.#news = news;
    if (this.#isShown) this.#note();
  }

  /** A failure to be said; with `FileReplaced` the file is read anew on Retry. */
  fail(error: unknown): void {
    if (error instanceof FileReplaced) {
      if (this.onReplaced()) return;
      this.#startAt({ byte: this.view.place.byte, fraction: 0 });
      this.#chrome.fail("The file has changed.", { retry: true });
      return;
    }
    const reason = error instanceof Error ? error.message : String(error);
    const status = this.#isShown ? this.#status() : "Not read";
    this.#chrome.fail(`The file could not be read: ${reason}`, { retry: true, status });
  }

  /** Reads the file and shows it where the reader was, or at `target`. */
  async open(target?: Target, tries = 3): Promise<void> {
    if (target !== undefined) this.#startAt(target);
    this.view.hasBroken = false;
    try {
      await this.file.open(this.#first.byte);
    } catch (error) {
      // It changed while it was read.
      if (error instanceof FileReplaced && tries > 1) await this.open(undefined, tries - 1);
      else this.fail(error);
      return;
    }
    const { byte, fraction } = this.#first;
    if (!(await this.window.goTo({ byte: Math.min(byte, this.file.end), fraction }))) return;
    this.#isShown = true;
    this.#chrome.clear();
    this.update();
  }

  goToStart(): Promise<boolean> {
    return this.window.goTo({ byte: this.file.start, fraction: 0 });
  }

  /** The end the file has now, not when it was looked at last. */
  async goToEnd(): Promise<void> {
    try {
      await this.bytes.refresh();
    } catch (error) {
      this.fail(error);
      return;
    }
    await this.window.goToEnd();
  }

  /** What is seen may be another part of the file now. */
  update(): void {
    if (this.#isUpdating) return;
    this.#isUpdating = true;
    // Once before the next paint, however much changed.
    requestAnimationFrame(() => {
      this.#isUpdating = false;
      if (this.#isShown) this.#show();
    });
  }

  /** The keys of the text itself; `true` when it took the key. */
  key(event: KeyboardEvent): boolean {
    if (event.altKey || event.shiftKey) return false;
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "a") this.#selection.selectAll();
    // In a large file the browser knows only the ends of what is loaded.
    else if (!this.#isShown || this.file.isSmall) return false;
    else if (event.key === "Home") void this.goToStart();
    else if (event.key === "End") void this.goToEnd();
    else return false;
    return true;
  }

  #listen(): void {
    const { scroller } = this.#elements;
    this.view.onChanged = () => this.update();
    this.bytes.onGrown(() => this.update());
    this.window.onFailed = (error) => this.fail(error);
    this.window.onSelectionDropped = () => this.#selection.dropped();
    this.#chrome.onRetry(() => void this.#retry());
    watchTouchScroll(scroller, (isTouched) => {
      this.window.isTouched = isTouched;
      if (!isTouched) this.update();
    });
    const stayAtStart = () => {
      if (!this.#isShown) this.#first = { byte: 0, fraction: 0 };
    };
    for (const act of READER_ACTS) scroller.addEventListener(act, stayAtStart, { passive: true });
  }

  #startAt(target: Target): void {
    if (this.#isShown) this.#first = target;
    this.#isShown = false;
    this.#anew();
  }

  /** Reads again after a failure (the server is back, the connection too) with a new URL. */
  async #retry(): Promise<void> {
    this.#forgetUrl();
    if (!this.#isShown) await this.open();
    else {
      await this.window.retry();
      this.update();
    }
  }

  #show(): void {
    void this.window.fill();
    this.#selection.look();
    if (this.window.isGoing) return;
    this.#page.saveState(() => ({ byte: this.view.place.byte }));
    const { scroller, place } = this.#elements;
    const { isSmall, start, end } = this.file;
    const seen = { top: this.view.place.byte, bottom: this.view.byteAt(scroller.clientHeight), start, end };
    this.#bars.show(isSmall ? undefined : positionOf(seen));
    for (const listener of this.#listeners) listener();
    const parts = [isSmall ? undefined : this.#nameOf(positionOf(seen)), this.detail()];
    place.textContent = parts.filter((part) => part !== undefined).join(" · ");
    place.hidden = place.textContent === "";
    this.#chrome.status(this.#status());
    this.#note();
  }

  #note(): void {
    if (this.window.hasFailed) return;
    this.#chrome.note(this.#news ?? this.#remark());
  }

  /** What is to be known of the way the text is shown. */
  #remark(): string | undefined {
    if (this.file.isBinary)
      return "This looks like a binary file: shown as text, control characters as symbols.";
    if (this.file.encoding === "windows-1252") return "This file is not valid UTF-8: shown as Windows-1252.";
    return this.view.hasBroken ? "Some bytes are no valid text: shown as \ufffd." : undefined;
  }

  #status(): string {
    return `${sizeText(this.file.end)} · ${ENCODING_NAMES[this.file.encoding]}`;
  }

  #nameOf(position: number): string {
    const { byte } = targetOf(position, this.file);
    return `${String(Math.round(position * 100))} %, ${sizeText(byte)}`;
  }
}
