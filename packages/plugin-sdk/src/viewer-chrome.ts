import { connect } from "./frame-page.ts";
import type { FrameWindow } from "./frame-window.ts";
import type { FrameFile, FramePage } from "./page-api.ts";

/** An element that shows a line of text and can hide (a DOM `<p>` is one). */
export interface ChromeText {
  textContent: string | null;
  /** Set to `true` or `false` (a DOM element also takes `"until-found"`). */
  hidden: boolean | string;
}

/** A button the chrome shows and hides (a DOM `<button>` is one). */
export interface ChromeButton {
  hidden: boolean | string;
  addEventListener(type: "click", listener: () => void): void;
}

/**
 * The header every built-in viewer page has (`fdash-page.css` styles it): a status line
 * (`role="status"`), a note (`role="note"`, hidden) and a Retry button (hidden).
 */
export interface ViewerChromeElements {
  readonly status: ChromeText;
  readonly notice: ChromeText;
  readonly retry: ChromeButton;
}

/** The status, note and Retry of a viewer page, driven one way by every page. */
export interface ViewerChrome {
  /** Shows `text` in the status line. */
  status(text: string): void;
  /** Shows a note beside the status (an encoding fallback, say); `undefined` hides it. */
  note(text: string | undefined): void;
  /**
   * A read failed: the note says why and, with `retry`, Retry is offered (fdash or the connection
   * may be back later, m6-plan item 16). `status` replaces the status line's text.
   */
  fail(text: string, options?: { readonly retry?: boolean; readonly status?: string }): void;
  /** Hides the note and Retry (the page shows something else now). */
  clear(): void;
  /**
   * Calls `listener` on Retry, after hiding the note and Retry and showing "Reading…" (the
   * listener shows the outcome). Retry is pressed once per failure.
   */
  onRetry(listener: () => void): void;
}

/** The status line's text while a page reads. Pages are in English, as fdash's tests are. */
export const READING_TEXT = "Reading…";

export function viewerChrome(elements: ViewerChromeElements): ViewerChrome {
  const { status, notice, retry } = elements;
  const note = (text: string | undefined) => {
    notice.textContent = text ?? "";
    notice.hidden = text === undefined;
  };
  const clear = () => {
    note(undefined);
    retry.hidden = true;
  };
  return {
    status: (text) => {
      status.textContent = text;
    },
    note,
    fail: (text, options = {}) => {
      note(text);
      if (options.status !== undefined) status.textContent = options.status;
      retry.hidden = options.retry !== true;
    },
    clear,
    onRetry: (listener) => {
      retry.addEventListener("click", () => {
        clear();
        status.textContent = READING_TEXT;
        listener();
      });
    },
  };
}

/** The region a viewer page reads in: named after the file, given the focus fdash hands over. */
export interface ViewerRegion {
  focus(): void;
  setAttribute(name: "aria-label", value: string): void;
}

/** What {@link openViewer} needs of the page's window (pass `window`). */
export interface ViewerWindow extends FrameWindow {
  readonly document: FrameWindow["document"] & { readonly documentElement: { lang: string } };
}

/**
 * The start every viewer page shares: connects to fdash, takes its locale, names `region` after
 * the opened file and gives it the focus now and whenever fdash hands it over. Without a file it
 * shows `noFile` in the status line and answers `undefined`.
 */
export async function openViewer(
  view: ViewerWindow,
  options: { readonly region: ViewerRegion; readonly chrome: ViewerChrome; readonly noFile: string },
): Promise<{ readonly page: FramePage; readonly file: FrameFile } | undefined> {
  const page = await connect(view);
  const { documentElement } = view.document;
  documentElement.lang = page.locale;
  page.onContext(({ locale }) => {
    documentElement.lang = locale;
  });
  const { file } = page;
  if (file === undefined) {
    options.chrome.status(options.noFile);
    return undefined;
  }
  const { region } = options;
  region.setAttribute("aria-label", file.displayName);
  page.onFocus(() => region.focus());
  region.focus();
  return { page, file };
}

/** The element `#id` of the page, typed by the caller; throws when the page has none (a bug). */
export function pageElement<T>(document: { getElementById(id: string): unknown }, id: string): T {
  const found = document.getElementById(id);
  if (found === null || found === undefined) throw new Error(`The page has no #${id}`);
  return found as T;
}
