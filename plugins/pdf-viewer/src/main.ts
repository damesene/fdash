import {
  type FileAccess,
  type FramePage,
  fileAccess,
  openViewer,
  pageElement,
  viewerChrome,
} from "@fdash-app/plugin-sdk/web";
import {
  getDocument,
  InvalidPDFException,
  PasswordException,
  type PDFDocumentLoadingTask,
  type PDFDocumentProxy,
  type PDFPageProxy,
} from "pdfjs-dist";
import { FIT_WIDTH, pageInView, percent, savedView, scaleOf, stepZoom, type Zoom } from "./layout.ts";
import { PDFJS_DATA_FILES, pdfjsDataUrls } from "./pdf-data.ts";
import { pdfInput } from "./pdf-input.ts";

/**
 * The PDF viewer's page (brief 8.7, M1-17): pdf.js reads the document fdash opened it on through a
 * capability URL (in ranges, as pages are needed) and draws each page into a canvas when it scrolls
 * into view. The browser's own PDF viewer cannot run in a sandboxed page under the plugin CSP, and
 * a sandboxed page cannot start a worker, so pdf.js runs its worker code in the page. Its ranges are
 * read through the SDK's `fileAccess`, which renews an expired URL as on every page.
 */

const element = <T extends HTMLElement>(id: string) => pageElement<T>(document, id);
const pages = element<HTMLElement>("pages");
const position = element<HTMLParagraphElement>("position");
const zoomStatus = element<HTMLParagraphElement>("zoom");
const chrome = viewerChrome({
  status: position,
  notice: element<HTMLParagraphElement>("notice"),
  retry: element<HTMLButtonElement>("retry"),
});
const buttons = {
  previous: element<HTMLButtonElement>("previous"),
  next: element<HTMLButtonElement>("next"),
  zoomOut: element<HTMLButtonElement>("zoom-out"),
  fit: element<HTMLButtonElement>("fit"),
  zoomIn: element<HTMLButtonElement>("zoom-in"),
};

/** Gap and padding around the pages (`main` in the page's style), left out of the fitted width. */
const STAGE_PADDING_PX = 24;

class PdfView {
  readonly #document: PDFDocumentProxy;
  readonly #first: PDFPageProxy;
  readonly #canvases: HTMLCanvasElement[] = [];
  /** The scale each canvas was drawn at (absent: not drawn, or drawn at an older scale). */
  readonly #drawn = new Map<number, number>();
  #zoom: Zoom = FIT_WIDTH;
  #current = 0;
  /** Where the view is kept (`page.saveState`), once it is where it was. */
  #keep: FramePage["saveState"] | undefined;
  readonly #observer: IntersectionObserver;

  constructor(document: PDFDocumentProxy, first: PDFPageProxy) {
    this.#document = document;
    this.#first = first;
    this.#observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting)
            void this.#draw(this.#canvases.indexOf(entry.target as HTMLCanvasElement));
        }
      },
      { root: pages, rootMargin: "100% 0px" },
    );
    for (let index = 0; index < document.numPages; index += 1) {
      const canvas = window.document.createElement("canvas");
      canvas.setAttribute("role", "img");
      canvas.setAttribute("aria-label", `Page ${String(index + 1)}`);
      canvas.setAttribute("aria-busy", "true");
      this.#canvases.push(canvas);
      pages.append(canvas);
      this.#observer.observe(canvas);
    }
  }

  get count(): number {
    return this.#document.numPages;
  }

  get scale(): number {
    const width = this.#first.getViewport({ scale: 1 }).width;
    return scaleOf(this.#zoom, width, pages.clientWidth - STAGE_PADDING_PX);
  }

  /** Sizes every page for the zoom (pages are assumed to share the first page's shape until drawn). */
  layout(): void {
    const { scale } = this;
    const fallback = this.#first.getViewport({ scale });
    for (const [index, canvas] of this.#canvases.entries()) {
      const drawnScale = this.#drawn.get(index);
      if (drawnScale === scale) continue;
      if (drawnScale === undefined) this.#size(canvas, fallback.width, fallback.height);
      this.#drawn.delete(index);
      canvas.setAttribute("aria-busy", "true");
    }
    // Pages in view are drawn again at the new scale.
    for (const canvas of this.#canvases) {
      this.#observer.unobserve(canvas);
      this.#observer.observe(canvas);
    }
    this.update();
  }

  /** Goes where the document was left and tells the page of every change from now on. */
  restore(page: Pick<FramePage, "state" | "saveState">): void {
    const saved = savedView(page.state);
    this.#zoom = saved.zoom;
    this.layout();
    if (saved.page > 0) this.goTo(saved.page);
    this.#keep = (state) => page.saveState(state);
  }

  zoomTo(zoom: Zoom): void {
    const page = this.#current;
    this.#zoom = zoom;
    this.layout();
    this.goTo(page);
  }

  zoomStep(direction: "in" | "out"): void {
    this.zoomTo(stepZoom(this.scale, direction));
  }

  goTo(index: number): void {
    const target = this.#canvases[Math.min(this.count - 1, Math.max(0, index))];
    if (target === undefined) return;
    pages.scrollTop = target.offsetTop - pages.offsetTop - STAGE_PADDING_PX / 2;
    this.update();
  }

  step(step: -1 | 1): void {
    this.goTo(this.#current + step);
  }

  /** The page in view, the buttons and the statuses. */
  update(): void {
    const tops = this.#canvases.map((canvas) => canvas.offsetTop - pages.offsetTop);
    this.#current = pageInView(tops, pages.scrollTop, pages.clientHeight);
    position.textContent = `Page ${String(this.#current + 1)} of ${String(this.count)}`;
    buttons.previous.disabled = this.#current <= 0;
    buttons.next.disabled = this.#current >= this.count - 1;
    zoomStatus.textContent =
      this.#zoom.kind === "width" ? `Fit · ${percent(this.scale)}` : percent(this.scale);
    this.#keep?.({ page: this.#current, zoom: this.#zoom });
  }

  #size(canvas: HTMLCanvasElement, width: number, height: number): void {
    canvas.style.setProperty("--page-width", `${String(Math.floor(width))}px`);
    canvas.style.setProperty("--page-height", `${String(Math.floor(height))}px`);
  }

  async #draw(index: number): Promise<void> {
    const canvas = this.#canvases[index];
    const { scale } = this;
    if (canvas === undefined || this.#drawn.get(index) === scale) return;
    this.#drawn.set(index, scale);
    const page = await this.#document.getPage(index + 1);
    const viewport = page.getViewport({ scale });
    // Drawn at the screen's pixel density, shown at the page's CSS size.
    const ratio = window.devicePixelRatio || 1;
    canvas.width = Math.floor(viewport.width * ratio);
    canvas.height = Math.floor(viewport.height * ratio);
    this.#size(canvas, viewport.width, viewport.height);
    try {
      await page.render({
        canvas,
        viewport,
        ...(ratio === 1 ? {} : { transform: [ratio, 0, 0, ratio, 0, 0] }),
      }).promise;
      if (this.#drawn.get(index) === scale) canvas.setAttribute("aria-busy", "false");
    } catch {
      this.#drawn.delete(index);
    }
  }
}

function bind(view: PdfView): void {
  buttons.previous.addEventListener("click", () => view.step(-1));
  buttons.next.addEventListener("click", () => view.step(1));
  buttons.zoomOut.addEventListener("click", () => view.zoomStep("out"));
  buttons.zoomIn.addEventListener("click", () => view.zoomStep("in"));
  buttons.fit.addEventListener("click", () => view.zoomTo(FIT_WIDTH));
  pages.addEventListener("scroll", () => view.update(), { passive: true });
  new ResizeObserver(() => view.layout()).observe(pages);
  window.addEventListener("keydown", (event) => {
    if (event.ctrlKey || event.altKey || event.metaKey) return;
    const keys: Readonly<Record<string, () => void>> = {
      ArrowLeft: () => view.step(-1),
      ArrowRight: () => view.step(1),
      Home: () => view.goTo(0),
      End: () => view.goTo(view.count - 1),
      "+": () => view.zoomStep("in"),
      "=": () => view.zoomStep("in"),
      "-": () => view.zoomStep("out"),
      "0": () => view.zoomTo(FIT_WIDTH),
    };
    const action = keys[event.key];
    if (action === undefined) return;
    event.preventDefault();
    action();
  });
}

/** The document being opened or shown, and the transport of its ranges (none for a whole read). */
let loading: PDFDocumentLoadingTask | undefined;
let ranges: { retryFailed(): void } | undefined;
/** The document is shown: a failed part is asked again on Retry, not the whole document. */
let shown = false;

/** Shows why the document is not (fully) shown; `retry` offers Retry (it may work later). */
function fail(text: string, retry = false): void {
  chrome.fail(text, shown ? { retry } : { retry, status: "" });
}

/** fdash or the connection is gone (a restart, a dropped connection): Retry may help (m6-plan item 16). */
const unreadable = () => fail("This document could not be read: fdash did not answer.", true);

async function open(access: FileAccess, page: FramePage): Promise<void> {
  const previous = loading;
  loading = undefined;
  await previous?.destroy();
  try {
    // The worker code runs in the page: pdf.js uses it instead of starting a worker.
    (globalThis as { pdfjsWorker?: unknown }).pdfjsWorker = await import("pdfjs-dist/build/pdf.worker.mjs");
    const input = await pdfInput(access, unreadable);
    ranges = "range" in input ? input.range : undefined;
    const task = getDocument({
      ...input,
      ...pdfjsDataUrls(document.baseURI),
      // The page's CSP compiles no WebAssembly: pdf.js uses its JavaScript decoders right away.
      useWasm: false,
    });
    loading = task;
    const pdf = await task.promise;
    const view = new PdfView(pdf, await pdf.getPage(1));
    bind(view);
    shown = true;
    view.restore(page);
  } catch (error) {
    if (error instanceof PasswordException) {
      fail("This document is protected by a password, which this viewer cannot ask for.");
    } else if (error instanceof InvalidPDFException) {
      fail("This file could not be read as a PDF document.");
    } else {
      unreadable();
    }
  }
}

async function start(): Promise<void> {
  const opened = await openViewer(window, { region: pages, chrome, noFile: "No document to show." });
  if (opened === undefined) return;
  if (PDFJS_DATA_FILES === 0) {
    fail("No document to show.");
    return;
  }
  const access = fileAccess(opened.page, opened.file.path);
  chrome.onRetry(() => {
    access.forget();
    if (shown) ranges?.retryFailed();
    else void open(access, opened.page);
  });
  await open(access, opened.page);
}

void start();
